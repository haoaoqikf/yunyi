import json

import pytest

from yunyi_core.storage import Store, message, save_setting
from experiments.physics_course.restore_history import restore_history


def test_restore_into_existing_timeline_preserves_evidence_and_personal_settings(tmp_path):
    src, dst = Store(tmp_path / "课堂"), Store(tmp_path / "日常")
    with src.connect() as db:
        save_setting(db, "vault", "classroom-only")
        rule = message(db, "用户", "请记住：教学测试代号", detail={"memory": True})
        db.execute("INSERT INTO memory(rule,enabled,source) VALUES (?,1,?)", ("教学测试代号", rule))
        question = message(db, "用户", "怎么比较？")
        card = {"type":"steps","title":"核对","items":[{"label":"读数","detail":"记下单位"}]}
        message(db, "云仪", "查看原始数据。", reply_to=question,
                detail={"sources":[question], "memory_sources":[rule], "components":[card]})
    with dst.connect() as db:
        save_setting(db, "vault", "my-settings")
        message(db, "用户", "你好")
        message(db, "云仪", "你好", reply_to=1)
    assert restore_history(src.path, dst.path) == 3
    assert restore_history(src.path, dst.path) == 0
    with dst.connect() as db:
        last = db.execute("SELECT * FROM message ORDER BY id DESC LIMIT 1").fetchone()
        detail = json.loads(last["detail"])
        assert last["reply_to"] == 4 and detail["sources"] == [4, 3]
        assert detail["components"] == [card] and detail["classroom"]["message"] == 3
        assert db.execute("SELECT count(*) FROM memory").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM message").fetchone()[0] == 5
        assert not list(db.execute("PRAGMA foreign_key_check"))
    with src.connect() as db:
        message(db, "用户", "继续")
        message(db, "云仪", "损坏的来源", detail={"sources":[9999]})
    with pytest.raises(ValueError, match="缺少在先来源"):
        restore_history(src.path, dst.path)
    with dst.connect() as db:
        assert db.execute("SELECT count(*) FROM message").fetchone()[0] == 5
