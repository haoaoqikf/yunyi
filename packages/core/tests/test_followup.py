from datetime import date
from zoneinfo import ZoneInfo

import httpx
import pytest
from yunyi_core.conversation import Conversation, timeline
from yunyi_core.errors import UserError
from yunyi_core.followup import Followup, daily
from yunyi_core.storage import Store

from support import StubRuntime


class Repo:
    def __init__(self):
        self.client = self
        self.head = "a"
        self.day = 1
        self.events = []
        self.reviews = []
        self.down = False

    def close(self):
        pass

    def get(self, path):
        if self.down:
            raise httpx.ConnectError("断网")
        if path == "/user":
            return {"login": "author"}
        assert path == "/repos/owner/repo/pulls/42"
        return {
            "user": {"login": "Author"},
            "state": "open",
            "head": {"sha": self.head},
            "updated_at": self.at,
            "html_url": "https://github.com/owner/repo/pull/42",
        }

    @property
    def at(self):
        return f"2026-11-{self.day:02d}T12:00:00Z"

    def pages(self, path):
        assert path.startswith("/repos/owner/repo/")
        return self.events if path.endswith("/timeline") else self.reviews

    def commit(self, sha):
        self.head = sha
        self.events.append(
            {"event": "committed", "committer": {"date": self.at}, "sha": sha}
        )

    def review(self, status):
        self.reviews.append(
            {
                "id": len(self.reviews) + 1,
                "user": {"login": "reviewer"},
                "state": status,
                "submitted_at": self.at,
                "commit_id": self.head,
            }
        )


def test_replay_offline_restart_rules_feedback(store, vault):
    repo = Repo()
    alerts = []

    def new(s):
        return Followup(
            s,
            vault,
            lambda event, data: alerts.append(data) if event == "reminder" else None,
            lambda _: repo,
        )

    pr = new(store)
    pr.configure("owner/repo", "read-only")
    with pytest.raises(UserError):
        pr.follow(42, "等审查", "other/repo")
    pr.follow(42, "等审查")
    repo.commit("a")
    repo.review("CHANGES_REQUESTED")
    pr.poll()
    assert not alerts  # 首次建立基线
    repo.day = 2
    repo.commit("b")
    pr.poll()
    repo.down = True
    with pytest.raises(UserError):
        pr.poll()
    repo.day = 3
    repo.review("CHANGES_REQUESTED")
    repo.down = False
    pr = new(Store(store.path.parent))
    pr.poll()
    pr.poll()
    assert len(alerts) == 1
    pr.feedback(alerts[0]["id"], "无需提醒")
    chat = Conversation(store, None, lambda *_: None, StubRuntime(None))
    rule = chat.memory("要求修改时提醒我", "owner/repo#42")["id"]
    chat.memory("要求修改时提醒我", id=rule, enabled=False)
    repo.day = 4
    repo.commit("c")
    pr.poll()
    repo.day = 5
    repo.review("CHANGES_REQUESTED")
    pr.poll()
    assert len(alerts) == 1
    with Store(store.path.parent).connect() as db:
        record = next(m for m in timeline(db)["messages"] if m["reminder"])
        assert (
            record["feedback"] == "无需提醒" and record["rule"] and record["event_url"]
        )
        assert db.execute("SELECT state FROM item").fetchone()[0] == "需要修改"


def test_missing_pr_does_not_block_other_items(store, vault):
    class PartialRepo(Repo):
        def get(self, path):
            if path.endswith("/41"):
                response = httpx.Response(
                    404, request=httpx.Request("GET", "https://api.github.com" + path)
                )
                response.raise_for_status()
            return super().get(path)

    repo = PartialRepo()
    followup = Followup(store, vault, lambda *_: None, lambda _: repo)
    followup.configure("owner/repo", "只读测试")
    followup.follow(41, "等待")
    followup.follow(42, "等审查")
    repo.commit("a")
    with pytest.raises(UserError, match="#41"):
        followup.poll()
    with store.connect() as db:
        assert (
            db.execute("SELECT state FROM item WHERE id='owner/repo#42'").fetchone()[0]
            == "等待审查"
        )
        assert not db.execute("SELECT 1 FROM coverage").fetchone()


def test_chart_coverage_midnight_dedup(store):
    with store.connect() as db:
        db.execute("INSERT INTO item(id,reason) VALUES ('a/b#1','等待')")
        db.executemany(
            "INSERT INTO coverage VALUES (?)", [("2026-11-02",), ("2026-11-03",)]
        )
        for n in (1, 2):
            db.execute(
                "INSERT INTO pr_event VALUES (?,?,?,?,?,?)",
                (str(n), "a/b#1", "2026-11-01T16:15:00Z", "需要修改", "link", 1),
            )
        days = daily(db, date(2026, 11, 3), ZoneInfo("Asia/Shanghai"))["days"]
        assert len(days) == 7 and days[-3]["count"] is None
        assert days[-2]["count"] == len(days[-2]["items"]) == 1
        assert days[-1]["count"] == 0


def test_rolling_week_query_phrasings():
    from yunyi_core.followup import asks_daily_pr_counts

    assert asks_daily_pr_counts("最近七天，每天新增多少个需要我处理的 PR？")
    assert asks_daily_pr_counts("从今天往前数七个自然日，哪些日子新轮到我处理的合并请求最多？")
    assert not asks_daily_pr_counts("最近七天，每天应该处理多少个阅读任务？")
    assert not asks_daily_pr_counts("哪个 PR 在等我处理？")
    assert not asks_daily_pr_counts("过去17天每天有多少个 PR？")
    assert not asks_daily_pr_counts("未来一周每天应该处理多少个 PR？")


def test_week_query_stays_global_with_multiple_tracked_prs(store):
    from yunyi_core.conversation import locate

    with store.connect() as db:
        for number in (21, 22):
            db.execute("INSERT INTO item(id, reason) VALUES (?, ?)", (f"e/r#{number}", "验收"))
        question = "最近七天，每天新增多少个需要我处理的 PR？再按先后教我如何跟进它们。"
        assert locate(db, question, None) == (None, None)
        assert locate(db, question, "e/r#21") == (None, None)


def test_service_poll_pauses_without_trust_and_stops_between_requests(store, vault):
    from yunyi_core.execution_trust import CAPABILITIES
    from yunyi_core.followup import GitHub
    from yunyi_core.service import Service

    events, requests = [], []
    scope = {key: spec[0] for key, spec in CAPABILITIES.items()}
    app = Service(store.path.parent, lambda event, _: events.append(event), vault, defer_polling=True)
    repo = Repo()
    revoke_during_request = True

    def respond(request):
        path = request.url.path
        requests.append(path)
        if path == "/user" and revoke_during_request:
            app.trust.revoke()
        payload = repo.get(path) if "/timeline" not in path and "/reviews" not in path else []
        return httpx.Response(200, json=payload)

    def factory(token):
        api = GitHub(token)
        api.client.close()
        api.client = httpx.Client(base_url="https://api.github.com", transport=httpx.MockTransport(respond))
        return api

    try:
        app.prs.factory = factory
        app.prs.configure("owner/repo", "read-only")
        app.prs.follow(42, "等审查")
        assert app.handlers["github.poll"]() == {"paused": True}
        assert not requests
        assert not app.timeline()["surfaces"]

        app.trust.grant(0, scope)
        assert app.handlers["github.poll"]() == {"paused": True}
        assert requests == ["/user"]
        with store.connect() as db:
            assert db.execute("SELECT cursor FROM item").fetchone()[0] is None

        revoke_during_request = False
        app.trust.grant(2, scope)
        assert app.handlers["github.poll"]() == {"items": 1}
        assert requests[-4:] == [
            "/user", "/repos/owner/repo/pulls/42",
            "/repos/owner/repo/issues/42/timeline", "/repos/owner/repo/pulls/42/reviews",
        ]
        assert "notice" not in events
    finally:
        app.close()
