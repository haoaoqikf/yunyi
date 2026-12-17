import json

import pytest

from yunyi_core.conversation import compact_timeline_messages, timeline
from yunyi_core.errors import UserError
from yunyi_core.protocol import envelope, validator
from yunyi_core.service import Service
from yunyi_core.storage import message
from yunyi_core.workspace_history import inspect


def test_compact_timeline_replaces_only_old_long_questions(store):
    prefix = "甲" * 60000
    with store.connect() as db:
        ids = []
        for i in range(50):
            question = message(db, "用户", prefix + str(i))
            reply = message(db, "云仪", "短回复", reply_to=question)
            ids.append(question)
        before = timeline(db)
        raw = json.dumps(before, ensure_ascii=False, separators=(",", ":")).encode()
        compact = {**before, "messages": compact_timeline_messages(before["messages"], keep_latest=True)}
        assert len(raw) > 9_000_000
        assert len(json.dumps(compact, ensure_ascii=False, separators=(",", ":")).encode()) < 300_000
        assert [m["id"] for m in compact["messages"]] == [m["id"] for m in before["messages"]]
        old = compact["messages"][0]
        assert old["body_preview"] is True and old["body"] == prefix[:512]
        assert compact["messages"][-2]["body"] == prefix + "49"
        assert compact["messages"][-1]["id"] == reply
        assert before["messages"][0]["body"] == prefix + "0"
        assert validator.is_valid(envelope("response", id="test", result=compact))
        detail = inspect(db, "turn", ids[0])
        assert detail["historyDetail"]["items"][0]["question_preview"] is True
        assert detail["historyDetail"]["items"][0]["question"] == prefix[:512]
        assert validator.is_valid(envelope("response", id="inspect", result=detail))


def test_history_request_reads_exact_prompt_by_id_and_will_not_read_other_roles(tmp_path, vault):
    svc = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        prompt = ("全文。\n" * 3300) + "完整后缀"
        with svc.store.connect() as db:
            id = message(db, "用户", prompt)
            reply = message(db, "云仪", "回复", reply_to=id)
        exact = svc.history_question_body(id)
        assert exact == {"questionBody": {"id": id, "body": prompt}}
        assert validator.is_valid(envelope("response", id="test", result=exact))
        for invalid in (reply, True, 10 ** 30):
            with pytest.raises(UserError):
                svc.history_question_body(invalid)
    finally:
        svc.close()
