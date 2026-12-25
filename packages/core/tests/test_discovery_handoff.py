from datetime import datetime, timezone

import pytest

from yunyi_core.discovery import INBOX
from yunyi_core.errors import UserError
from yunyi_core.service import Service
from yunyi_core.storage import message, save_setting, setting


def test_research_consumes_only_confirmed_registered_change(tmp_path, vault, monkeypatch):
    app = Service(tmp_path, lambda *_: None, vault, defer_polling=True, discovery_feeds=(), discovery_explore=False)
    now = datetime.now(timezone.utc).isoformat()
    def item(letter):
        url = f"https://example.org/{letter}"
        return {"id": "change:" + letter * 24, "kind": "change", "title": f"GraphKit {letter} released",
                "reason": "测试资料", "draft": f"核对虚构资料。来源：{url}",
                "source": {"url": url, "label": "Fixture", "time": now}}
    selected, other = item("a"), item("b")
    try:
        with app.store.connect() as db:
            save_setting(db, INBOX, {"items": [selected, other], "batch": [selected["id"], other["id"]]})
        def inbox():
            with app.store.connect() as db:
                return setting(db, INBOX)["items"]

        # An invalid or refused send cannot consume a recommendation.
        with pytest.raises(UserError):
            app.send("", discovery_id=selected["id"])
        assert inbox() == [selected, other]
        with monkeypatch.context() as patch:
            def reject():
                raise UserError("拒绝登记")
            patch.setattr(app.chat, "_assert_capacity", reject)
            with pytest.raises(UserError, match="拒绝登记"):
                app.send(selected["draft"], discovery_id=selected["id"])
        assert inbox() == [selected, other]

        before_answer = []
        def answer(mid, token):
            before_answer.append(inbox())
            with app.store.connect() as db:
                db.execute("UPDATE message SET status='完成' WHERE id=?", (mid,))
                reply = message(db, "云仪", "已收到合成问题。", reply_to=mid)
            app.chat._release(mid)
            return reply
        monkeypatch.setattr(app.chat, "_answer", answer)
        app.send("不再研究这条资料", discovery_id=selected["id"])
        assert before_answer[-1] == [selected, other]
        result = app.send(selected["draft"] + " 只分析这次变化。", discovery_id=selected["id"])
        assert result["id"]
        assert before_answer[-1] == [other]  # before model evaluation begins
        assert inbox() == [other]
        with app.store.connect() as db:
            assert db.execute("SELECT 1 FROM discovery_dismissal WHERE id=?", (selected["id"],)).fetchone()
            assert not db.execute("SELECT 1 FROM discovery_dismissal WHERE id=?", (other["id"],)).fetchone()
        # Repeated/stale ID does not remove the other record.
        app.send(other["draft"], discovery_id=selected["id"])
        assert inbox() == [other]
    finally:
        app.close()
