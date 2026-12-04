# -*- mode: python ; coding: utf-8 -*-
# 独立测试构建，仅写入测试运行的临时目录，生产 PyInstaller 入口不读此文件。
from pathlib import Path

support = Path(SPECPATH)
production = support.parents[2] / "packages" / "core" / "desktop.spec"
source = production.read_text(encoding="utf-8")
entry = 'str(core / "src/yunyi_core/__main__.py")'
assert source.count(entry) == 1
source = source.replace(entry, repr(str(support / "delivery-core.py")))
SPECPATH = str(production.parent)
exec(compile(source, str(production), "exec"))
