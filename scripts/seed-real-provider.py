"""把日常安装里的真实供应商配置复制到隔离数据目录。

只读复制供应商行、默认模型与凭据命名空间，不读取、不导出密钥；复制后隔离目录
与日常安装共用同一命名空间，因此不要在该目录的清理流程里删除凭据条目。
"""

import argparse
import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages/core/src"))

from yunyi_core.storage import Store, message, save_setting, setting  # noqa: E402

SOURCE = Path(os.environ.get("YUNYI_DATA_DIR") or Path.home() / ".yunyi") / "yunyi.sqlite3"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--workspace", default="", help="可选：写入本地工作目录")
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--old-capability-replies", action="store_true")
    args = parser.parse_args()
    if not args.source.is_file():
        raise SystemExit("找不到日常数据库，请先在云仪中配置供应商。")

    uri = args.source.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        model = setting(db, "model")
        namespace = setting(db, "vault")
        if not model or not namespace:
            raise SystemExit("请先在云仪设置默认模型。")
        provider = db.execute(
            "SELECT id,name,api,base_url,models FROM provider WHERE id=?",
            (model["id"],),
        ).fetchone()
        if provider is None:
            raise SystemExit("默认供应商不存在。")

    store = Store(Path(args.data_dir))
    with store.connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", tuple(provider))
        save_setting(db, "model", model)
        save_setting(db, "vault", namespace)
        if args.workspace:
            save_setting(db, "workspace", str(Path(args.workspace).resolve()))
        if args.old_capability_replies:
            for question, answer in (
                ("你能编辑文件吗？", "我不能写入或编辑文件。"),
                ("能通过终端查询硬件吗？", "我没有终端工具。"),
            ):
                mid = message(db, "用户", question)
                message(db, "云仪", answer, reply_to=mid)
    print(
        json.dumps(
            {
                "provider": provider["name"],
                "api": provider["api"],
                "model": model["model"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    sys.exit(main())
