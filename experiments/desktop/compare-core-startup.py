"""对照运行同源 PyInstaller 核心，报告状态 RPC 的启动耗时。"""

import argparse
import json
from pathlib import Path
from statistics import median
import subprocess
import tempfile
from time import perf_counter


def sample(binary, directory):
    command = {"version": 1, "kind": "request", "id": "boot", "method": "status", "params": {}}
    start = perf_counter()
    with subprocess.Popen(
        [str(binary), "--data-dir", str(directory)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW,
    ) as core:
        core.stdin.write(json.dumps(command) + "\n")
        core.stdin.flush()
        for line in core.stdout:
            response = json.loads(line)
            if response.get("id") == "boot" and response.get("result", {}).get("ready"):
                milliseconds = round((perf_counter() - start) * 1000)
                break
        else:
            raise RuntimeError(f"{binary} 未返回 ready")
        core.stdin.close()
        if core.wait(timeout=15):
            raise RuntimeError(f"{binary} 退出异常")
    return milliseconds


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("single", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--runs", type=int, default=10)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("至少测量一次")
    with tempfile.TemporaryDirectory(prefix="yunyi-core-ab-") as work:
        root = Path(work)
        results = {}
        bins = {"single": args.single.resolve(), "folder": args.folder.resolve()}
        first = {name: sample(binary, root / name) for name, binary in bins.items()}
        for index in range(args.runs):
            order = list(bins) if index % 2 == 0 else list(reversed(bins))
            for name in order:
                results.setdefault(name, []).append(sample(bins[name], root / name))
            print(json.dumps({"run": index + 1, **{name: values[-1] for name, values in results.items()}}), flush=True)
        print(json.dumps({"empty_first_ms": first, "samples_ms": results,
                          "median_ms": {name: median(values) for name, values in results.items()}}))


if __name__ == "__main__":
    main()
