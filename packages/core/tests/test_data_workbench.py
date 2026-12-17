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
