# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
import ast
import os
import importlib.util
import pkgutil
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata, is_module_or_submodule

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
# Yunyi instantiates OpenAI-compatible and Anthropic models, and uses the
# Harness FileSystem/Shell capabilities. Its own UI, scheduling, memory and
# workers do not use the framework's optional UIs, realtime or cloud tools.
# TYPE_CHECKING imports in the Harness package otherwise pull in every
# unrelated integration even when it is not installed/used at runtime.
# Full collection is a diagnostic escape hatch, not the normal Release.
full = os.environ.get("YUNYI_CORE_FULL") == "1"
excludes = []
if not full:
    harness = importlib.util.find_spec("pydantic_ai_harness")
    active_harness = {"file_system", "filesystem", "shell", "announce_working_directory"}
    excludes = [
        "pytest", "_pytest",
        "pydantic_ai._cli", "pydantic_ai.ui", "pydantic_ai.realtime",
        *("pydantic_ai_harness." + entry.name
          for entry in pkgutil.iter_modules(harness.submodule_search_locations)
          if not entry.name.startswith("_") and entry.name not in active_harness),
    ]

def wanted(module):
    return not any(is_module_or_submodule(module, exclude) for exclude in excludes)

if not full:
    # New application capabilities must deliberately update the collection
    # boundary; otherwise a source-only test could pass with a broken installer.
    for source in (core / "src/yunyi_core").rglob("*.py"):
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom) and node.module == "pydantic_ai_harness":
                if any(alias.name not in {"FileSystem", "Shell"} for alias in node.names):
                    raise ValueError(f"Update desktop Harness collection for new capability: {source.name}")
            imports = ([node.module] if isinstance(node, ast.ImportFrom) and node.module else
                       [alias.name for alias in node.names] if isinstance(node, ast.Import) else [])
            if any(not wanted(module) for module in imports):
                raise ValueError(f"Update desktop collection for newly used module: {source.name}")

a = Analysis([str(core / "src/yunyi_core/__main__.py")], pathex=[str(core / "src")],
             datas=files + metadata
             + collect_data_files("jsonschema_specifications")
             + collect_data_files("genai_prices"),
             hiddenimports=collect_submodules("acp")
             + collect_submodules("pydantic_ai", filter=wanted)
             + collect_submodules("pydantic_ai_harness", filter=wanted)
             + collect_submodules("httpx2")
             + collect_submodules("uvicorn")
             + collect_submodules("websockets")
             + ["sqlalchemy.dialects.sqlite.pysqlite", "send2trash"],
             excludes=excludes)
pyz = PYZ(a.pure)
if os.environ.get("YUNYI_CORE_ONEFILE") == "1":
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="yunyi-core",
              console=True, upx=False)
else:
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="yunyi-core",
              console=True, upx=False)
    bundle = COLLECT(exe, a.binaries, a.datas, upx=False, name="core")
