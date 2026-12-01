# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
import os
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

core = Path(SPECPATH)
files = [(str(core / "migrations"), "yunyi_core/migrations"),
         (str(core.parent / "protocol/schemas/v1.json"), "yunyi_core/resources")]
a = Analysis([str(core / "src/yunyi_core/__main__.py")], pathex=[str(core / "src")],
             datas=files + collect_data_files("jsonschema_specifications"),
             hiddenimports=collect_submodules("acp") + ["sqlalchemy.dialects.sqlite.pysqlite"])
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="yunyi-core-" + os.environ["YUNYI_BUILD_TRIPLE"],
          console=True, upx=False)
