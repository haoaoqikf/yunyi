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
        str(root / "build/pyinstaller" / f"{target}-{'onefile' if single_file else 'onedir'}"),
        str(root / "packages/core/desktop.spec"),
    ],
    check=True,
)
