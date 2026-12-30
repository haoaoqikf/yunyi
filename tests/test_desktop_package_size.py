from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import struct
import sys
from types import ModuleType, SimpleNamespace

import pytest

spec = spec_from_file_location("desktop_package_size",
                               Path(__file__).resolve().parents[1] / "scripts/desktop-package-size.py")
audit = module_from_spec(spec)
spec.loader.exec_module(audit)


def test_installer_pe_size_is_file_size(tmp_path):
    path = tmp_path / "setup.exe"
    data = bytearray(128)
    data[:2] = b"MZ"
    struct.pack_into("<I", data, 60, 96)
    data[96:100] = b"PE\0\0"
    path.write_bytes(data)
    assert audit.inspect_installer(path) == len(data)
    path.write_bytes(b"MZ")
    with pytest.raises(ValueError, match="not a Windows executable"):
        audit.inspect_installer(path)


def fixture_core(tmp_path, monkeypatch, names):
    core = tmp_path / "core"
    for relative in ("yunyi-core.exe", "_internal/yunyi_core/web/index.html",
                     "_internal/yunyi_core/web/assets/index.js",
                     "_internal/yunyi_core/resources/v1.json",
                     "_internal/yunyi_core/migrations/env.py", "_internal/certifi/cacert.pem"):
        path = core / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"123")
    module = ModuleType("PyInstaller.archive.readers")
    class Reader:
        toc = {"PYZ.pyz": None}
        def __init__(self, _):
            pass
        def open_embedded_archive(self, _):
            return SimpleNamespace(toc=dict.fromkeys(names))
    module.CArchiveReader = Reader
    monkeypatch.setitem(sys.modules, module.__name__, module)
    return core


def test_reports_modules_and_actual_payload_size(tmp_path, monkeypatch):
    core = fixture_core(tmp_path, monkeypatch, audit.REQUIRED_MODULES)
    report = audit.inspect_core(core)
    assert report["bytes"] == 18
    assert report["modules"] == len(audit.REQUIRED_MODULES)
    assert sum(report["groups"].values()) == 18


def test_rejects_missing_runtime_or_web_assets(tmp_path, monkeypatch):
    names = list(audit.REQUIRED_MODULES)
    names.remove("pydantic_ai_harness.shell")
    core = fixture_core(tmp_path, monkeypatch, names)
    with pytest.raises(ValueError, match="pydantic_ai_harness.shell"):
        audit.inspect_core(core)
    names.append("pydantic_ai_harness.shell")
    (core / "_internal/yunyi_core/web/index.html").unlink()
    with pytest.raises(ValueError, match="web/index.html"):
        audit.inspect_core(core)


def test_lean_rejects_test_modules_but_full_comparison_can_keep_them(tmp_path, monkeypatch):
    core = fixture_core(tmp_path, monkeypatch, [*audit.REQUIRED_MODULES, "_pytest.assertion"])
    with pytest.raises(ValueError, match="contains pytest"):
        audit.inspect_core(core)
    assert audit.inspect_core(core, full=True)["modules"] == len(audit.REQUIRED_MODULES) + 1
