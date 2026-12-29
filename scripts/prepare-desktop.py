"""从仓库根目录运行，准备 Tauri sidecar 和 Windows 图标。"""

import argparse
import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--target",
    choices=["x86_64-pc-windows-msvc", "x86_64-pc-windows-gnu"],
    default="x86_64-pc-windows-msvc",
    help="桌面宿主的 Rust 目标",
)
target = parser.parse_args().target
single_file = os.environ.get("YUNYI_CORE_ONEFILE") == "1"
full = os.environ.get("YUNYI_CORE_FULL") == "1"
compact_disk = os.environ.get("YUNYI_CORE_COMPACT_DISK") == "1"
# NSIS uses solid LZMA. Individually deflating thousands of Python modules
# prevents the installer from exploiting repeated bytecode across modules.
# Level 0 preserves an ordinary, indexed PYZ archive; it shifts compression
# to the installer, trading installed disk space for smaller downloads.
profile = ("onefile" if single_file else "full" if full else
           "lean-compact" if compact_disk else "lean-solid")
packaging_env = dict(os.environ)
if not single_file and not full:
    packaging_env["PYINSTALLER_ZLIB_COMPRESSION_LEVEL"] = "6" if compact_disk else "0"

host = root / "apps/desktop/src-tauri"
subprocess.run([sys.executable, str(root / "scripts/desktop-icons.py")], check=True)
# The server serves the exact same production frontend as Tauri.
subprocess.run(["npm.cmd" if os.name == "nt" else "npm", "run", "build"],
               cwd=root, check=True)
subprocess.run(
    [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--distpath",
        str(host / "binaries" / "comparison" if single_file else host / "binaries"),
        "--workpath",
        str(root / "build/pyinstaller" / f"{target}-{profile}"),
        str(root / "packages/core/desktop.spec"),
    ],
    env=packaging_env, check=True,
)

# Inspect the exact frozen directory, before Tauri builds its NSIS installer.
# The single-file comparison is explicitly separate from production.
if not single_file:
    subprocess.run(
        [sys.executable, str(root / "scripts/desktop-package-size.py"), "--core-only",
         "--core", str(host / "binaries/core")],
        check=True,
    )
