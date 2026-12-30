import os
from tempfile import TemporaryDirectory

import pytest
from yunyi_core.storage import Store


def pytest_configure(config):
    # 后台脚本必须位于 Git 仓库外。每轮独立目录也避免 Windows 的 pytest-current 联接冲突。
    if config.option.basetemp is None:
        session = TemporaryDirectory(prefix="yunyi-core-")
        config.option.basetemp = os.path.join(session.name, "tests")
        config.add_cleanup(session.cleanup)


@pytest.fixture(autouse=True)
def clean_proxy_environment(monkeypatch):
    """带方括号的 IPv6 no_proxy 会让 httpx 解析失败，测试中统一为简单值。"""
    for name in ("no_proxy", "NO_PROXY"):
        monkeypatch.setenv(name, "localhost,127.0.0.1")
    for name in ("all_proxy", "ALL_PROXY"):
        monkeypatch.delenv(name, raising=False)


class TestVault:
    def __init__(self):
        self.data = {}

    def get(self, id):
        return self.data.get(id)

    def put(self, id, value):
        if value:
            self.data[id] = value
        else:
            self.data.pop(id, None)


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path / "云仪")


@pytest.fixture
def vault():
    return TestVault()
