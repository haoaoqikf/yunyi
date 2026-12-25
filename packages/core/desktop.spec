# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
import os
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

core = Path(SPECPATH)
files = [(str(core / "migrations"), "yunyi_core/migrations"),
         (str(core.parent / "protocol/schemas/v1.json"), "yunyi_core/resources")]
web = core.parents[1] / "apps/desktop/dist"
if web.is_dir():
    files.append((str(web), "yunyi_core/web"))
# 运行时用 importlib.metadata 读取版本信息，缺少发行版元数据会在启动时失败。
metadata = []
for distribution in (
    "genai-prices",
    "pydantic-ai-slim",
    "pydantic-ai-harness",
    "pydantic-graph",
    "httpx2",
    "httpcore2",
    "logfire-api",
    "opentelemetry-api",
    "tiktoken",
    "truststore",
):
    try:
        metadata += copy_metadata(distribution)
    except Exception:
        pass
a = Analysis([str(core / "src/yunyi_core/__main__.py")], pathex=[str(core / "src")],
             datas=files + metadata
             + collect_data_files("jsonschema_specifications")
             + collect_data_files("genai_prices"),
             hiddenimports=collect_submodules("acp")
             + collect_submodules("pydantic_ai")
             + collect_submodules("pydantic_ai_harness")
             + collect_submodules("httpx2")
             + collect_submodules("uvicorn")
             + collect_submodules("websockets")
             + ["sqlalchemy.dialects.sqlite.pysqlite", "send2trash"])
pyz = PYZ(a.pure)
if os.environ.get("YUNYI_CORE_ONEFILE") == "1":
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="yunyi-core",
              console=True, upx=False)
else:
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="yunyi-core",
              console=True, upx=False)
    bundle = COLLECT(exe, a.binaries, a.datas, upx=False, name="core")
