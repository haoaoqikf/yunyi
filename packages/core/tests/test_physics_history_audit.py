"""课堂验收脚本须区分证据不足、重复答复、虚假的新一轮压缩。"""

import json
import runpy
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "verify-physics-history.py"
audit = runpy.run_path(str(SCRIPT))


def test_missing_database_is_reported_without_creating_it(tmp_path):
    database = tmp_path / "absent.sqlite3"
    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(database), str(tmp_path)], capture_output=True, check=False
    )
    assert result.returncode == 2
    assert not database.exists()


def test_trace_pairs_a_retry_with_one_persisted_reply(tmp_path):
    data = {"问题": "判断方向", "引用原文": [], "事项与启用偏好": []}
    attempt = {"user_id": 1, "label": "quiz", "model": "sample", "prompt": "指导\n" + json.dumps(data)}
    result = {**attempt, "assistant_id": 2, "raw": "向左", "body": "向左", "components": []}
    for filename, records in (("outbound", [attempt, attempt]), ("attempts", [attempt]), ("calls", [result])):
        (tmp_path / f"{filename}.jsonl").write_text("\n".join(map(json.dumps, records)), encoding="utf8")

    db_path = tmp_path / "classroom.sqlite3"
    with sqlite3.connect(db_path) as db:
        db.execute(
            "CREATE TABLE message(id INTEGER,role TEXT,body TEXT,status TEXT,item TEXT,reply_to INTEGER,detail TEXT)"
        )
        db.executemany(
            "INSERT INTO message VALUES(?,?,?,?,?,?,?)",
            [
                (1, "用户", "判断方向", "完成", None, None, "{}"),
                (2, "云仪", "向左", "完成", None, 1, '{"sources":[]}'),
            ],
        )
    messages = audit["read_messages"](db_path)
    turns, missing = audit["verify_trace"](tmp_path, messages)
    assert set(turns) == {"quiz"} and not missing

    messages[3] = {**messages[2], "id": 3}
    with pytest.raises(audit["AuditError"], match="唯一关联"):
        audit["verify_trace"](tmp_path, messages)


def test_old_bulk_cannot_certify_a_new_compression():
    messages = {i: {"body": "测" * 9000 if i == 1 else "短", "detail": {}} for i in range(1, 5)}
    sources = [{"id": 1, "body": "测…"}]
    turns = {f"phase1-lab{i}": {"mid": i + 1} for i in range(1, 4)}
    turns["phase1-check"] = {"mid": 5, "aid": 6, "quoted": 2, "data": {"引用原文": sources}}
    with pytest.raises(audit["AuditError"], match="独立超预算"):
        audit["verify_compression"](turns, messages)


def test_damped_frequency_cannot_be_replaced_with_undamped_frequency():
    turns = {"phase3-check": {"reply": "β=0.400 s⁻¹，角频率为 4.00 rad/s"}}
    with pytest.raises(audit["AuditError"], match="参照值"):
        audit["verify_physics"](turns)


def test_assignment_recheck_only_required_after_the_student_submits():
    turns = {"final-recap": {}, "final-recap-recheck": {}}
    assert audit["verify_retested_assignment"](turns) == []
    turns["transfer-answer"] = {}
    assert audit["verify_retested_assignment"](turns) == ["transfer-recheck"]
