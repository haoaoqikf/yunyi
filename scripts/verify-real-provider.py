"""用日常供应商配置在隔离数据目录里发一条真实问题，验证真实网络路径。

只读复制供应商行、模型选择与凭据命名空间，不读取、不导出密钥。
"""

import argparse
import json
import os
import sqlite3
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

from yunyi_core.service import Service
from yunyi_core.storage import Store, save_setting, setting

QUESTION = "请只回复：连接正常。"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        type=Path,
        default=Path(os.environ.get("YUNYI_DATA_DIR") or Path.home() / ".yunyi")
        / "yunyi.sqlite3",
    )
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args()
    if not args.source.is_file():
        raise SystemExit("找不到日常数据库，请先在云仪中配置供应商。")
    with closing(sqlite3.connect(args.source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        model, namespace = setting(db, "model"), setting(db, "vault")
        if not model or not namespace:
            raise SystemExit("请先在云仪设置默认模型。")
        provider = db.execute(
            "SELECT id,name,api,base_url,models FROM provider WHERE id=?",
            (model["id"],),
        ).fetchone()
        if not provider:
            raise SystemExit("默认供应商不存在。")

    directory = Path(tempfile.mkdtemp(prefix="yunyi-real-provider-"))
    with Store(directory / "data").connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", provider)
        save_setting(db, "model", model)
        save_setting(db, "vault", namespace)

    app = Service(directory / "data", lambda *_: None)
    started = time.monotonic()
    try:
        app.handlers["chat.send"](text=QUESTION)
        deadline = started + args.timeout
        while time.monotonic() < deadline:
            data = app.handlers["timeline"]()
            question = data["messages"][0]
            if question["status"] != "发送中":
                break
            time.sleep(0.25)
        data = app.handlers["timeline"]()
        question = data["messages"][0]
        reply = next((m for m in data["messages"] if m.get("reply_to") == question["id"]), None)
        if question["status"] != "完成" or not reply or not reply["body"].strip():
            raise SystemExit(
                "真实供应商未完成回答："
                + json.dumps(
                    {
                        "status": question["status"],
                        "detail": question["detail"],
                        "seconds": round(time.monotonic() - started, 2),
                    },
                    ensure_ascii=False,
                )
            )
        print(
            json.dumps(
                {
                    "provider": provider[1],
                    "model": model["model"],
                    "seconds": round(time.monotonic() - started, 2),
                    "question": QUESTION,
                    "answer": reply["body"][:500],
                },
                ensure_ascii=False,
            )
        )
    finally:
        app.close()


if __name__ == "__main__":
    sys.exit(main())
