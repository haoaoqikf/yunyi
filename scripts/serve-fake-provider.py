"""桌面验收用的本地假供应商。

按脚本返回一次 write_file 工具调用和一条最终回答，并把地址写进指定数据目录的
供应商设置。保持运行，直到被终止。

用法：
    python scripts/serve-fake-provider.py --data-dir <目录> --workspace <目录>
"""

import argparse
import json
import sys
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "packages/core/src"))
sys.path.insert(0, str(root / "packages/core/tests"))

from fixtures.fake_provider import FakeProvider  # noqa: E402
from yunyi_core.panels import example_panel  # noqa: E402
from yunyi_core.service import Service  # noqa: E402
from yunyi_core.storage import Store  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--data-dir", required=True)
parser.add_argument("--workspace", required=True)
parser.add_argument("--target", default="验收.md")
parser.add_argument("--rounds", type=int, default=3, help="可重复的授权轮次")
parser.add_argument(
    "--tool",
    choices=["write", "trash", "secret", "views"],
    default="write",
    help="生成哪一类交互：写入、回收站删除、凭据配置或四类视图",
)
args = parser.parse_args()

steps = []
for index in range(args.rounds if args.tool != "views" else 0):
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

if args.tool == "views":
    panel = example_panel()
    panel["state"][0]["label"] = "每月投入金额（按当前计划持续投入，不含临时追加的资金）"
    steps = [
        {"kind": "tool", "name": "list_items", "args": {}},
        {"kind": "tool", "name": "show_tasks", "args": {}},
        {"kind": "tool", "name": "show_file", "args": {"path": "说明.txt"}},
        {"kind": "text", "text": json.dumps({
            "body": "已查询关注事项、任务和文件。下面是验收用的示例统计。",
            "components": [{
                "type": "bar", "title": "示例统计",
                "x_label": "日期", "x_unit": "", "y_label": "数量", "y_unit": "项",
                "categories": ["周一", "周二"], "values": [2, 3],
            }, panel],
        }, ensure_ascii=False)},
        {"kind": "text", "text": "第一次生成的片段。", "delay": 45},
        {"kind": "text", "text": "重试后的完整回答。"},
    ]

provider = FakeProvider("openai", steps)

with provider:
    workspace = Path(args.workspace)
    workspace.mkdir(parents=True, exist_ok=True)
    if args.tool == "trash":
        for index in range(args.rounds):
            (workspace / f"{index + 1}-旧稿{index + 1}.txt").write_text(
                "验收用旧稿。", encoding="utf-8"
            )
    if args.tool == "views":
        (workspace / "说明.txt").write_text("验收用说明文件。", encoding="utf-8")
        with Store(Path(args.data_dir)).connect() as db:
            db.execute(
                "INSERT INTO item(id,reason,state) VALUES (?,?,?)",
                ("demo/repo#42", "等待设计评审", "关注"),
            )
    service = Service(Path(args.data_dir), lambda *_: None, defer_polling=True)
    try:
        saved = service.providers.save(
            {
                "name": "验收假供应商",
                "api": "openai",
                "base_url": provider.base_url,
                "models": [{"id": "fake"}],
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
