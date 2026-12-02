"""桌面验收用的本地假供应商。

按脚本返回一次 write_file 工具调用和一条最终回答，并把地址写进指定数据目录的
供应商设置。保持运行，直到被终止。

用法：
    python scripts/serve-fake-provider.py --data-dir <目录> --workspace <目录>
"""

import argparse
import sys
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "packages/core/src"))
sys.path.insert(0, str(root / "packages/core/tests"))

from fixtures.fake_provider import FakeProvider  # noqa: E402
from yunyi_core.service import Service  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--data-dir", required=True)
parser.add_argument("--workspace", required=True)
parser.add_argument("--target", default="验收.md")
parser.add_argument("--rounds", type=int, default=3, help="可重复的授权轮次")
parser.add_argument(
    "--tool",
    choices=["write", "trash", "secret"],
    default="write",
    help="生成哪一类交互：写入、回收站删除或凭据配置",
)
args = parser.parse_args()

steps = []
for index in range(args.rounds):
    if args.tool == "trash":
        steps.append(
            {
                "kind": "tool",
                "name": "move_to_trash",
                "args": {"paths": [f"{index + 1}-旧稿{index + 1}.txt"]},
            }
        )
        steps.append({"kind": "text", "text": "已移入回收站。"})
    elif args.tool == "secret":
        steps.append(
            {"kind": "tool", "name": "request_config", "args": {"item": "github_token"}}
        )
        steps.append({"kind": "text", "text": "请填写只读凭据。"})
    else:
        steps.append(
            {
                "kind": "tool",
                "name": "write_file",
                "args": {"path": f"{index + 1}-{args.target}", "content": "界面验收写入。"},
            }
        )
        steps.append({"kind": "text", "text": "已写入。"})

provider = FakeProvider("openai", steps)

with provider:
    workspace = Path(args.workspace)
    workspace.mkdir(parents=True, exist_ok=True)
    if args.tool == "trash":
        for index in range(args.rounds):
            (workspace / f"{index + 1}-旧稿{index + 1}.txt").write_text(
                "验收用旧稿。", encoding="utf-8"
            )
    service = Service(Path(args.data_dir), lambda *_: None, defer_polling=True)
    try:
        saved = service.providers.save(
            {
                "name": "验收假供应商",
                "api": "openai",
                "base_url": provider.base_url,
                "models": ["fake"],
            },
            key="fake-key",
        )
        service.providers.select(saved["id"], "fake")
        service.handlers["workspace.configure"](path=str(workspace))
    finally:
        service.close()
    print(f"ready {provider.base_url}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass
