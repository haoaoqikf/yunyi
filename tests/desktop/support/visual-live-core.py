"""真实供应商的浏览器验收入口：仅替换凭据取得方式，不替换模型和工具。"""

import argparse
import logging
import re
import os
from pathlib import Path
import sys
from types import ModuleType
from uuid import uuid4

if sys.platform != "win32":
    class UnavailableWindowsAPI(ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            raise RuntimeError("可视化验收不执行 Windows 进程工具")

    for module in ("win32api", "win32con", "win32job"):
        sys.modules[module] = UnavailableWindowsAPI(module)

from yunyi_core import service
from yunyi_core.__main__ import main
from yunyi_core.agent import runtime
from yunyi_core.storage import Store, save_setting

MODEL = "deepseek-v4.1-flash"
PROVIDER = str(uuid4())


class SafeDiagnostics(logging.Handler):
    def emit(self, record):
        if not record.exc_info or record.exc_info[1] is None:
            return
        error = record.exc_info[1]
        kind = type(error).__name__
        if not re.fullmatch(r"[A-Za-z]+", kind):
            kind = "Unknown"
        status = getattr(error, "status_code", None)
        code = status if type(status) is int and 100 <= status <= 599 else "none"
        name = next((tool for tool in ("create_web_artifact", "create_text_artifact")
                     if tool in str(error)), "none")
        print(f"VISUAL_DIAG error={kind} http={code} tool={name}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    data = parser.parse_args().data_dir.resolve()
    if not data.parent.name.startswith("yunyi-visual-live-"):
        raise SystemExit("必须使用独立验收数据目录")
    key = os.environ.pop("OPENCODE_GO_API_KEY", "")
    if not key:
        raise SystemExit("缺少真实模型密钥，不能进行验收")

    logging.getLogger().handlers[:] = [SafeDiagnostics()]
    logging.getLogger().setLevel(logging.ERROR)

    class LiveVault:
        def __init__(self, _namespace):
            pass

        def get(self, provider):
            return key if provider == PROVIDER else None

    # 固定目标，不接受运行时输入覆盖，防止带凭据访问其它主机。
    service.Vault = LiveVault
    if sys.platform != "win32":
        from pydantic_ai.capabilities import LocalWorkspace
        runtime.WindowsWorkspace = LocalWorkspace
    import json

    with Store(data).connect() as db:
        db.execute(
            "INSERT INTO provider(id,name,api,base_url,models) VALUES (?,?,?,?,?)",
            (PROVIDER, "OpenCode Go", "openai", "https://opencode.ai/inference/go/openai/v1",
             json.dumps([{"id": MODEL, "context_window": 262144}])),
        )
        save_setting(db, "model", {"id": PROVIDER, "model": MODEL})
    sys.argv = [sys.argv[0], "--data-dir", str(data)]
    main()
