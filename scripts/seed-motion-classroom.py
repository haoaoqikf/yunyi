"""为运动验收新建空课堂，只引用日常默认模型配置，不复制对话或密钥。"""
import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from yunyi_core.storage import Store, setting, save_setting


def seed(directory, source):
    if directory.exists():
        raise ValueError("验收目录必须不存在，禁止覆盖已有课堂。")
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        model, namespace = setting(db, "model"), setting(db, "vault")
        if not model or not namespace:
            raise ValueError("请先在云仪设置默认模型。")
        provider = db.execute("SELECT id,name,api,base_url,models FROM provider WHERE id=?", (model["id"],)).fetchone()
        if not provider:
            raise ValueError("默认供应商不存在。")
    with Store(directory).connect() as db:
        db.execute("INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)", provider)
        save_setting(db, "model", model)
        # 仅引用现有凭据命名空间；本脚本不读取、写入或导出密钥。
        save_setting(db, "vault", namespace)
    print(model["model"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--source", type=Path, default=Path(os.environ["LOCALAPPDATA"], "app.yunyi.desktop", "yunyi.sqlite3"))
    args = parser.parse_args()
    seed(args.directory, args.source)
