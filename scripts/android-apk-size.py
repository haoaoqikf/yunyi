#!/usr/bin/env python3
"""Report packaged APK bytes (ZIP-compressed sizes), not installed disk usage."""
from __future__ import annotations

import argparse
from collections import defaultdict
from pathlib import Path
import re
import sys
import zipfile

MIB = 1024 * 1024
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "apps/android/src-tauri/gen/android/app/build/outputs/apk"
DEFAULT_BUDGET_MIB = 30


def category(name: str) -> str:
    if name.startswith("lib/") and name.endswith(".so"):
        return "Native libraries"
    if name.startswith("assets/"):
        return "Assets / frontend"
    if re.fullmatch(r"classes\d*\.dex", name):
        return "DEX / Java-Kotlin"
    if name.startswith("res/") or name == "resources.arsc":
        return "Android resources"
    return "Other files"


def inspect_apk(path: Path) -> dict:
    groups: dict[str, int] = defaultdict(int)
    native_abis = set()
    files: list[tuple[str, int, int]] = []
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            if entry.is_dir():
                continue
            groups[category(entry.filename)] += entry.compress_size
            files.append((entry.filename, entry.compress_size, entry.file_size))
            if category(entry.filename) == "Native libraries":
                native_abis.add(entry.filename.split("/")[1])
    actual = path.stat().st_size
    return {
        "bytes": actual,
        "groups": dict(groups),
        "overhead": actual - sum(groups.values()),
        "abis": sorted(native_abis),
        "files": sorted(files, key=lambda row: row[1], reverse=True),
    }


def find_apks(variant: str, output: Path = OUTPUT) -> list[Path]:
    return sorted(
        path for path in output.rglob("*.apk")
        if path.name.endswith(f"-{variant}.apk")
        and variant in path.relative_to(output).parts[:-1]
    )


def mib(value: int) -> str:
    return f"{value / MIB:.2f} MiB"


def print_report(path: Path, info: dict, baseline: dict | None = None) -> None:
    print(f"\n{path.name}: {mib(info['bytes'])} ({info['bytes'] / 1_000_000:.2f} MB)")
    print(f"Native ABI: {', '.join(info['abis']) or '(none)'}")
    for group, size in sorted(info["groups"].items(), key=lambda row: row[1], reverse=True):
        print(f"  {group:24} {mib(size):>12}  {100 * size / info['bytes']:5.1f}%")
    print(f"  {'ZIP/signing overhead':24} {mib(info['overhead']):>12}")
    print("Largest packaged entries (compressed / uncompressed):")
    for name, packed, raw in info["files"][:10]:
        print(f"  {mib(packed):>12} / {mib(raw):>12}  {name}")
    if baseline:
        delta = info["bytes"] - baseline["bytes"]
        print(f"Change from baseline: {delta / MIB:+.2f} MiB ({100 * delta / baseline['bytes']:+.1f}%)")
    if info["bytes"] > DEFAULT_BUDGET_MIB * MIB:
        print(f"Advisory: exceeds the {DEFAULT_BUDGET_MIB} MiB preview target.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", metavar="APK", nargs="*", type=Path, help="Explicit APK paths; default: built variant")
    parser.add_argument("--variant", choices=["release", "debug"], default="release")
    parser.add_argument("--baseline", type=Path, help="Compare with a previous APK")
    parser.add_argument("--max-mib", type=float, help="Optional hard limit for a build or CI check")
    args = parser.parse_args(argv)
    if args.max_mib is not None and args.max_mib <= 0:
        parser.error("--max-mib must be positive")
    paths = args.apk or find_apks(args.variant)
    if not paths:
        print(f"No {args.variant} APK found in {OUTPUT}. Build it first or pass the APK path.", file=sys.stderr)
        return 1
    failed = False
    try:
        baseline = inspect_apk(args.baseline) if args.baseline else None
        for path in paths:
            info = inspect_apk(path)
            print_report(path, info, baseline)
            if not args.apk and (info["abis"] != ["arm64-v8a"] or not any(
                name == "lib/arm64-v8a/libyunyi_android_lib.so" for name, _, _ in info["files"]
            )):
                print("Expected the single ARM64 Yunyi native library in this build.", file=sys.stderr)
                failed = True
            if args.max_mib is not None and info["bytes"] > args.max_mib * MIB:
                print(f"APK exceeds the {args.max_mib:g} MiB hard limit.", file=sys.stderr)
                failed = True
    except (OSError, zipfile.BadZipFile) as error:
        print(f"Cannot analyze APK: {error}", file=sys.stderr)
        return 1
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
