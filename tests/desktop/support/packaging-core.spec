# -*- mode: python ; coding: utf-8 -*-
# Exactly the production collection rules, with a separate Linux fixture entry.
from pathlib import Path

support = Path(SPECPATH)
production = support.parents[2] / "packages/core/desktop.spec"
source = production.read_text(encoding="utf-8")
entry = 'str(core / "src/yunyi_core/__main__.py")'
assert source.count(entry) == 1
source = source.replace(entry, repr(str(support / "packaging-core.py")))
SPECPATH = str(production.parent)
exec(compile(source, str(production), "exec"))
