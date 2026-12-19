import json
from io import BytesIO
from threading import Event
from urllib.parse import urlsplit

import pytest

from support import harness
from yunyi_core import data_workbench


@pytest.mark.parametrize("conflicting", [(100.0, 999.0), (999.0, 100.0)])
def test_conflicting_annual_observations_do_not_reach_the_workbench_or_cache(tmp_path, vault, monkeypatch, conflicting):
    fixed = False

    def fetch(request, *, timeout):
        country = urlsplit(request.full_url).path.split("/")[3]
        values = (conflicting if not fixed else [100.0, 100.0]) if country == "CHN" else [200.0]
        rows = [
            {"countryiso3code": country, "indicator": {"id": data_workbench.METRICS["gdp"]},
             "date": "2022", "value": value}
            for value in values
        ]
        return BytesIO(json.dumps([{}, rows]).encode())

    monkeypatch.setattr(data_workbench, "urlopen", fetch)
    with harness(tmp_path, vault) as (app, provider):
        update = Event()
        app.workbenches.emit = lambda *_: update.set()

        def settled(workbench):
            while True:
                update.clear()
                snapshot = app.handlers["workbench.get"](id=workbench)
                if snapshot["phase"] != "loading":
                    return snapshot
                assert update.wait(5), "workbench did not finish loading"

        asked = app.send("比较中国和日本2020年到2022年的人均GDP")
        snapshot = settled(asked["workbench"])
        assert snapshot["phase"] == "partial"
        assert snapshot["series"] == {"JPN": [[2022, 200.0]]}
        assert snapshot["failures"] == ["CHN"]
        with app.store.connect() as db:
            assert [row["country"] for row in db.execute("SELECT country FROM data_workbench_cache")] == ["JPN"]

        fixed = True
        app.handlers["workbench.update"](id=snapshot["id"], version=snapshot["version"], action="refresh")
        recovered = settled(snapshot["id"])
        assert recovered["phase"] == "complete"
        assert recovered["series"] == {"CHN": [[2022, 100.0]], "JPN": [[2022, 200.0]]}
        assert recovered["failures"] == []
        assert not provider.requests


@pytest.mark.parametrize("measure", [
    "人均GDP同比增速",
    "人均GDP复合增长率",
    "人均GDP与人均国民总收入",
    "人均 GDP 和 GNI",
])
def test_level_workbench_does_not_swallow_derived_or_multi_metric_request(tmp_path, vault, monkeypatch, measure):
    from yunyi_core.service import Service

    request = f"比较中国和日本2020年到2022年的{measure}"
    calls = []

    def fetch(metric, country, year):
        calls.append((metric, country))
        return [[2022, 100.0]]

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    monkeypatch.setattr(data_workbench, "_fetch", fetch)
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "需要按你指定的完整指标核实数据。"}]) as (app, provider):
        app.discovery.changed = lambda: None
        sent = app.handlers["chat.send"](text=request)
        assert "workbench" not in sent, "单指标水平工作台不能截走整个多指标或增长率请求"
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        assert "需要按你指定的完整指标核实数据" in answer["body"]
        assert request in json.dumps(provider.requests[0]["body"], ensure_ascii=False)
        assert not calls
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM data_workbench").fetchone()[0] == 0


def test_single_level_trend_still_opens_local_workbench(tmp_path, vault, monkeypatch):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    monkeypatch.setattr(data_workbench, "_fetch", lambda metric, country, year: [[2022, 100.0]])
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        sent = app.handlers["chat.send"](text="比较中国和日本2020年到2022年的人均GDP增长趋势")
        snapshot = app.handlers["workbench.get"](id=sent["workbench"])
        assert snapshot["metric"] == "gdp"
        assert (snapshot["start"], snapshot["end"]) == (2020, 2022)
        assert snapshot["countries"] == ["CHN", "JPN"]
        assert not provider.requests


def test_followup_filter_respects_the_viewed_workbench_version(tmp_path, vault, monkeypatch):
    from yunyi_core.errors import UserError
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    monkeypatch.setattr(data_workbench, "_fetch", lambda metric, country, year: [
        [2020, 100.0], [2021, 101.0], [2022, 102.0],
    ])
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        send = app.handlers["chat.send"]
        id = send(text="比较中国和日本2020年到2022年的人均GDP趋势")["workbench"]
        old = app.handlers["workbench.get"](id=id)
        current = app.handlers["workbench.update"](
            id=id, version=old["version"], countries=["CHN", "JPN", "KOR"],
        )["workbenches"][0]
        with app.store.connect() as db:
            count = db.execute("SELECT count(*) FROM message").fetchone()[0]

        with pytest.raises(UserError, match="筛选刚刚改变"):
            send(text="只看2021到2022年", workbench_id=id, workbench_version=old["version"])

        unchanged = app.handlers["workbench.get"](id=id)
        assert unchanged["version"] == current["version"]
        assert (unchanged["start"], unchanged["end"]) == (2020, 2022)
        assert unchanged["countries"] == ["CHN", "JPN", "KOR"]
        with app.store.connect() as db:
            assert db.execute("SELECT count(*) FROM message").fetchone()[0] == count
            assert db.execute("SELECT count(*) FROM agent_run").fetchone()[0] == 0

        fresh = send(text="只看2021到2022年", workbench_id=id, workbench_version=current["version"])
        updated = app.handlers["workbench.get"](id=id)
        assert fresh["workbench"] == id
        assert (updated["start"], updated["end"]) == (2021, 2022)
        assert updated["countries"] == ["CHN", "JPN", "KOR"]
        assert send(text="只看2020到2022年", workbench_id=id)["workbench"] == id
    finally:
        app.close()
