import pytest
from yunyi_core.storage import Store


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
