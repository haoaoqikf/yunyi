import json
from pathlib import Path

from alembic.script import ScriptDirectory
from yunyi_core.protocol import validator
from yunyi_core.storage import Store, message


def test_shared_contract():
    path = Path(__file__).parents[2] / "protocol/fixtures/v1.json"
    fixtures = json.loads(path.read_text(encoding="utf-8"))
    assert all(validator.is_valid(value) for value in fixtures["valid"])
    assert not any(validator.is_valid(value) for value in fixtures["invalid"])


def test_migrates_and_preserves_existing_record(tmp_path):
    directory = tmp_path / "全新目录"
    head = ScriptDirectory(str(Path(__file__).parents[1] / "migrations")).get_current_head()
    assert head
    with Store(directory).connect() as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == head
        id = message(db, "用户", "已关注")
    with Store(directory).connect() as db:
        assert (
            db.execute("SELECT body FROM message WHERE id=?", (id,)).fetchone()[0]
            == "已关注"
        )
