#!/usr/bin/env python3
"""Report the frozen core footprint separately from the compressed Windows installer."""
from __future__ import annotations

import argparse
from collections import defaultdict
import os
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[1]
HOST = ROOT / "apps/desktop/src-tauri"
MIB = 1024 * 1024
DEFAULT_BUDGET_MIB = 40
REQUIRED_MODULES = (
    "yunyi_core.role_server", "yunyi_core.role_worker", "yunyi_core.role_client",
    "yunyi_core.role_web", "yunyi_core.role_mobile",
    "pydantic_ai.models.openai", "pydantic_ai.models.anthropic",
    "pydantic_ai_harness.file_system", "pydantic_ai_harness.shell",
    "ddgs", "acp", "uvicorn", "websockets", "openpyxl", "pypdf",
    "sqlalchemy.dialects.sqlite.pysqlite",
)


def inspect_core(core: Path, *, full: bool = False) -> dict:
    from PyInstaller.archive.readers import CArchiveReader

    executable = core / ("yunyi-core.exe" if (core / "yunyi-core.exe").is_file() else "yunyi-core")
    if not executable.is_file():
        raise ValueError(f"missing frozen core: {core}")
    archive = CArchiveReader(str(executable))
    pyz_name = next((name for name in archive.toc if name.endswith(".pyz")), None)
    if pyz_name is None:
        raise ValueError("missing frozen Python module archive")
    modules = archive.open_embedded_archive(pyz_name).toc
    missing = sorted(set(REQUIRED_MODULES).difference(modules))
    if missing:
        raise ValueError(f"missing required runtime modules: {', '.join(missing)}")
    if not full and any(name.split(".")[0] in {"pytest", "_pytest"} for name in modules):
        raise ValueError("lean frozen core contains pytest")
    internal = core / "_internal"
    for path in ("yunyi_core/web/index.html", "yunyi_core/resources/v1.json",
                 "yunyi_core/migrations/env.py", "certifi/cacert.pem"):
        if not (internal / path).is_file():
            raise ValueError(f"missing required runtime resource: {path}")
    if not (internal / "yunyi_core/web/assets").is_dir():
        raise ValueError("missing shared Web/Android frontend assets")
    groups: dict[str, int] = defaultdict(int)
    total = 0
    for path in core.rglob("*"):
        if not path.is_file() or path.is_symlink():
            continue
        relative = path.relative_to(core).parts
        group = "/".join(relative[:2]) if relative[0] == "_internal" else relative[0]
        size = path.stat().st_size
        groups[group] += size
        total += size
    return {"bytes": total, "modules": len(modules), "groups": dict(groups)}


def inspect_installer(path: Path) -> int:
    """Validate that the selected file is a Windows PE installer, without running it."""
    with path.open("rb") as stream:
        header = stream.read(64)
        if len(header) != 64 or header[:2] != b"MZ":
            raise ValueError(f"not a Windows executable: {path}")
        offset = struct.unpack_from("<I", header, 60)[0]
        stream.seek(offset)
        if stream.read(4) != b"PE\0\0":
            raise ValueError(f"invalid PE header: {path}")
    return path.stat().st_size


def default_installer() -> Path:
    # Tauri supports default as well as explicitly selected Rust targets.
    candidates = sorted((HOST / "target").glob("**/release/bundle/nsis/*-setup.exe"))
    if len(candidates) != 1:
        raise ValueError("expected one NSIS setup; pass --installer with the exact built file")
    return candidates[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", type=Path, default=HOST / "binaries/core")
    parser.add_argument("--installer", type=Path)
    parser.add_argument("--core-only", action="store_true")
    parser.add_argument("--full", action="store_true", default=os.environ.get("YUNYI_CORE_FULL") == "1")
    parser.add_argument("--budget-mib", type=float, default=DEFAULT_BUDGET_MIB)
    parser.add_argument("--strict-budget", action="store_true")
    args = parser.parse_args()
    if args.budget_mib <= 0 or args.core_only and args.installer:
        parser.error("choose a positive budget and either --core-only or --installer")
    try:
        report = inspect_core(args.core, full=args.full)
        print(f"Frozen core: {report['bytes'] / MIB:.2f} MiB (uncompressed), "
              f"{report['modules']:,} Python modules")
        for group, size in sorted(report["groups"].items(), key=lambda item: -item[1])[:15]:
            print(f"  {size / MIB:8.2f} MiB  {group}")
        if args.core_only:
            return 0
        installer = args.installer or default_installer()
        size = inspect_installer(installer)
        print(f"Windows NSIS installer: {size / MIB:.2f} MiB ({size:,} bytes): {installer.name}")
        if size > args.budget_mib * MIB:
            print(f"Size warning: above {args.budget_mib:g} MiB target.", file=sys.stderr)
            return 1 if args.strict_budget else 0
        print(f"Size budget passed: <= {args.budget_mib:g} MiB")
        return 0
    except (OSError, ValueError, ImportError) as error:
        print(f"Desktop package check failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
