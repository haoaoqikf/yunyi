#!/usr/bin/env python3
"""Report packaged APK bytes (ZIP-compressed sizes), not installed disk usage."""
from __future__ import annotations

import argparse
from collections import defaultdict
from pathlib import Path
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile

MIB = 1024 * 1024
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "apps/android/src-tauri/gen/android/app/build/outputs/apk"
DEFAULT_BUDGET_MIB = 30
YUNYI_NATIVE = "lib/arm64-v8a/libyunyi_android_lib.so"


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



def arm64_elf_sections(data: bytes) -> set[str]:
    """Inspect ELF64 little-endian AArch64 sections without platform tools."""
    if len(data) < 64 or data[:6] != b"\x7fELF\x02\x01":
        raise ValueError("expected a little-endian ELF64 native library")
    if struct.unpack_from("<HH", data, 16) != (3, 183):
        raise ValueError("expected an AArch64 shared object (ET_DYN)")
    shoff = struct.unpack_from("<Q", data, 40)[0]
    shentsize, shnum, shstrndx = struct.unpack_from("<HHH", data, 58)
    if (not shoff or shentsize < 64 or not shnum or not 0 < shstrndx < shnum
            or shoff + shentsize * shnum > len(data)):
        raise ValueError("invalid or missing ELF section table")
    strings = shoff + shentsize * shstrndx
    string_offset, string_size = struct.unpack_from("<QQ", data, strings + 24)
    if string_offset + string_size > len(data):
        raise ValueError("invalid ELF section name table")
    names = data[string_offset:string_offset + string_size]
    sections = set()
    for index in range(shnum):
        offset = struct.unpack_from("<I", data, shoff + shentsize * index)[0]
        end = names.find(b"\0", offset)
        if end < 0:
            raise ValueError("invalid ELF section name")
        sections.add(names[offset:end].decode("ascii", errors="replace"))
    return sections


def validate_release_native(path: Path) -> None:
    """Fail on corrupt archives, foreign ABIs or native symbols in Release."""
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError("APK ZIP integrity check failed")
        libraries = [entry.filename for entry in archive.infolist()
                     if category(entry.filename) == "Native libraries"]
        if libraries.count(YUNYI_NATIVE) != 1 or any(
            not name.startswith("lib/arm64-v8a/") for name in libraries
        ):
            raise ValueError("expected a single ARM64 Yunyi native library and only ARM64 dependencies")
        for name in libraries:
            sections = arm64_elf_sections(archive.read(name))
            forbidden = sorted(section for section in sections
                               if section.startswith((".debug", ".zdebug", ".stab"))
                               or section == ".gnu_debugdata"
                               or (name == YUNYI_NATIVE and section == ".symtab"))
            if forbidden:
                raise ValueError(f"{name} contains Release debug/symbol sections: {', '.join(forbidden)}")
    print("Release native validation: ARM64, ZIP integrity and ELF symbol stripping passed.")


def verify_apk_signature(path: Path) -> None:
    """Run Android SDK apksigner directly via Java on Windows or Linux."""
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not sdk:
        raise ValueError("Set ANDROID_HOME or ANDROID_SDK_ROOT to verify APK signing")
    candidates = list(Path(sdk).glob("build-tools/*/lib/apksigner.jar"))
    if not candidates:
        raise ValueError("Android Build Tools apksigner.jar not found")
    def version(jar: Path) -> tuple[int, ...]:
        return tuple(int(part) for part in re.findall(r"\d+", jar.parents[1].name))
    jar = max(candidates, key=version)
    java_home = os.environ.get("JAVA_HOME")
    java = str(Path(java_home) / "bin" / ("java.exe" if os.name == "nt" else "java")) if java_home else shutil.which("java")
    if not java:
        raise ValueError("Java not found for APK signature verification")
    result = subprocess.run([java, "-jar", str(jar), "verify", str(path)],
                            capture_output=True, text=True, check=False, timeout=120)
    if result.returncode != 0:
        raise ValueError(f"APK signature verification failed: {result.stderr.strip() or result.stdout.strip()}")
    print("APK signature verification: passed.")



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
    parser.add_argument("--verify-release", action="store_true", help="Validate ZIP integrity, ARM64 ELF stripping and Android signing")
    parser.add_argument("--max-mib", type=float, help="Optional hard limit for a build or CI check")
    args = parser.parse_args(argv)
    if args.max_mib is not None and args.max_mib <= 0:
        parser.error("--max-mib must be positive")
    if args.verify_release and args.variant != "release":
        parser.error("--verify-release requires the release variant")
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
                name == YUNYI_NATIVE for name, _, _ in info["files"]
            )):
                print("Expected the single ARM64 Yunyi native library in this build.", file=sys.stderr)
                failed = True
            if args.verify_release:
                validate_release_native(path)
                verify_apk_signature(path)
            if args.max_mib is not None and info["bytes"] > args.max_mib * MIB:
                print(f"APK exceeds the {args.max_mib:g} MiB hard limit.", file=sys.stderr)
                failed = True
    except (OSError, ValueError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        print(f"Cannot analyze APK: {error}", file=sys.stderr)
        return 1
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
