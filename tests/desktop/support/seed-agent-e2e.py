"""准备桌面审批验收的隔离数据目录：假供应商、工作目录和独立凭据命名空间。

供应商密钥写入 Windows 凭据管理器本次专用命名空间，验收结束后由
``--cleanup`` 删除，不接触日常数据与密钥。
"""

import argparse
import json
import sys
from pathlib import Path
from uuid import uuid4

from yunyi_core.providers import Vault
from yunyi_core.storage import Store, save_setting


def seed(data, work, port):
    work = Path(work).resolve()
    if not work.is_dir():
        raise SystemExit("工作目录必须已存在")
    provider = str(uuid4())
    namespace = str(uuid4())
    with Store(Path(data)).connect() as db:
        db.execute(
            "INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
            (
                provider,
                "假供应商",
                "openai",
                f"http://127.0.0.1:{port}/v1",
                json.dumps([{"id": "fake", "context_window": 262144}]),
            ),
        )
        save_setting(db, "model", {"id": provider, "model": "fake"})
        save_setting(db, "vault", namespace)
        save_setting(db, "workspace", str(work))
    Vault("yunyi/" + namespace).put(provider, "agent-e2e-key")
    print(json.dumps({"provider": provider, "namespace": namespace}))


def cleanup(namespace, provider):
    Vault("yunyi/" + namespace).put(provider, None)
    print("credential removed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    make = sub.add_parser("seed")
    make.add_argument("data", type=Path)
    make.add_argument("work", type=Path)
    make.add_argument("port", type=int)
    drop = sub.add_parser("cleanup")
    drop.add_argument("namespace")
    drop.add_argument("provider")
    args = parser.parse_args()
    if args.command == "seed":
        seed(args.data, args.work, args.port)
    else:
        cleanup(args.namespace, args.provider)
