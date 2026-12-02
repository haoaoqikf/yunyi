"""验收驱动的隔离边界：只复制所选配置，不读取密钥或复制个人历史。"""
import runpy
from pathlib import Path

import pytest
from yunyi_core.storage import Store, message, save_setting, setting

seed = runpy.run_path(str(Path(__file__).parents[3] / "scripts/seed-motion-classroom.py"))["seed"]


def test_motion_classroom_is_empty_and_source_unchanged(store, tmp_path):
    with store.connect() as db:
        for id in ("chosen", "other"):
            db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", (id, id, "openai", "https://example.invalid/v1", '[{"id":"test","context_window":262144}]'))
        save_setting(db, "model", {"id": "chosen", "model": "test"})
        save_setting(db, "vault", "source-namespace")
        save_setting(db, "github", {"repo": "private/repo"})
        message(db, "用户", "私有历史")
    before = store.path.read_bytes()
    target = tmp_path / "motion"
    seed(target, store.path)
    assert store.path.read_bytes() == before
    with Store(target).connect() as db:
        assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0] == 0
        assert [row[0] for row in db.execute("SELECT id FROM provider")] == ["chosen"]
        assert setting(db, "github") is None
        assert setting(db, "vault") == "source-namespace"
    with pytest.raises(ValueError, match="禁止覆盖"):
        seed(target, store.path)
    assert store.path.read_bytes() == before


def test_missing_default_does_not_create_target(store, tmp_path):
    target = tmp_path / "missing-config"
    with pytest.raises(ValueError, match="默认模型"):
        seed(target, store.path)
    assert not target.exists()
