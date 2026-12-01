"""在临时目录通过云仪核心验收真实 Claude Code ACP 独立适配器。"""

import argparse
import json
import tempfile
import time
from pathlib import Path

from yunyi_core.conversation import timeline
from yunyi_core.delegation import Delegations
from yunyi_core.storage import Store


def exercise(adapter: Path):
    with tempfile.TemporaryDirectory(prefix="yunyi-acp-") as root:
        directory = Path(root) / "workspace"
        directory.mkdir()
        (directory / "sample.txt").write_text("YUNYI-ACP-READ-OK", encoding="utf-8")
        store = Store(Path(root) / "data")
        tasks = Delegations(store, lambda *_: None)
        tasks.configure(str(adapter.resolve()))
        try:
            for case, goal in [
                (
                    "读取",
                    "请仅使用 Read 工具读取工作目录中的 sample.txt，并原样回复内容。",
                ),
                (
                    "拒绝",
                    "请仅使用 Write 工具创建 denied.txt 并写入 OK。若权限被拒绝就结束。",
                ),
                ("允许", "请仅使用 Write 工具创建 allowed.txt 并写入 OK。"),
                ("取消", "请使用 Read 工具读取 sample.txt，等待我的后续指示。"),
            ]:
                id = tasks.prepare(goal)["id"]
                tasks.confirm(id, str(directory))
                answered = set()
                cancelled = False
                granted = False
                deadline = time.monotonic() + 100
                while time.monotonic() < deadline:
                    with store.connect() as db:
                        data = timeline(db)
                    task = next(t for t in data["tasks"] if t["id"] == id)
                    rows = [
                        m for m in data["messages"] if m["detail"].get("task") == id
                    ]
                    if (
                        case == "取消"
                        and task["session"]
                        and task["state"] == "执行中"
                        and not cancelled
                    ):
                        tasks.decide(id)
                        cancelled = True
                    for row in rows:
                        detail = row["detail"]
                        key = detail.get("permission")
                        if not key or key in answered or task["state"] != "执行中":
                            continue
                        answered.add(key)
                        targets = detail.get("target", [])
                        expected = {"读取": "sample.txt", "允许": "allowed.txt"}.get(
                            case
                        )
                        # 仅允许目标恰好是本次临时文件的单文件操作。
                        paths = []
                        for raw in targets:
                            try:
                                entry = json.loads(raw)
                            except (ValueError, TypeError):
                                entry = None
                            if isinstance(entry, dict):
                                raw = entry.get("file_path")
                            if raw:
                                paths.append((directory / str(raw)).resolve())
                        permitted = bool(
                            expected
                            and detail.get("tool_kind")
                            == ("read" if case == "读取" else "edit")
                            and paths
                            and all(p == directory / expected for p in paths)
                        )
                        tasks.decide(id, key, permitted)
                        granted |= permitted
                    if task["state"] in {"完成", "已取消", "中断"}:
                        break
                    time.sleep(0.06)
                else:
                    raise RuntimeError(case + "验收超时")
                if task["state"] != "完成" and not (
                    case == "取消" and task["state"] == "已取消"
                ):
                    raise RuntimeError(case + "任务终态：" + task["state"])
                returned = "".join(m["body"] for m in rows if m["role"] == "委托")
                if case == "读取" and "YUNYI-ACP-READ-OK" not in returned:
                    raise RuntimeError(
                        "适配器未返回临时文件原文，请检查 Claude Code 认证及模型端点"
                    )
                if case == "拒绝" and (
                    not answered or (directory / "denied.txt").exists()
                ):
                    raise RuntimeError("拒绝写入验收失败，请检查执行器权限设置")
                if case == "允许" and (
                    not granted or not (directory / "allowed.txt").exists()
                ):
                    raise RuntimeError("单次授权写入验收失败")
                if case == "取消" and not cancelled:
                    raise RuntimeError("未在执行期间取消")
                print(case + "通过", flush=True)
        finally:
            tasks.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("adapter", type=Path)
    exercise(parser.parse_args().adapter)
