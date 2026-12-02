"""四类视图实例：数据由核心查询构造，模型只决定展示哪一份。"""

import json
from pathlib import Path

from support import harness
from yunyi_core.surfaces import MODELS
from yunyi_core.execution_trust import CAPABILITIES


def surface(data, kind):
    return [s for s in data["surfaces"] if s["kind"] == kind]


def ask(app, provider, name, args, text="好的。"):
    provider.steps.extend(
        [{"kind": "tool", "name": name, "args": args}, {"kind": "text", "text": text}]
    )
    app.handlers["chat.send"](text="看看这些")
    return app.handlers["timeline"]()


def test_every_protocol_kind_has_a_core_model():
    schema = json.loads(
        (Path(__file__).parents[2] / "protocol/schemas/v1.json").read_text(
            encoding="utf-8"
        )
    )
    kinds = set(schema["definitions"]["surfaceKind"]["enum"])
    assert set(MODELS) == kinds


def test_list_items_opens_a_bounded_table(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            for index in range(25):
                db.execute(
                    "INSERT INTO item(id,reason,state) VALUES (?,?,?)",
                    (f"demo/repo#{index}", "等待评审", "关注"),
                )
        data = ask(app, provider, "list_items", {})
        tables = surface(data, "table")
        assert len(tables) == 1
        table = tables[0]["payload"]
        assert table["columns"] == ["事项", "原因", "状态"]
        assert len(table["rows"]) == 20
        assert table["truncated"] is True
        assert table["rows"][0][0].startswith("demo/repo#")


def test_daily_counts_opens_a_chart_with_the_same_numbers(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "daily_pr_counts", {"days": 7})
        charts = surface(data, "chart")
        assert len(charts) == 1
        payload = charts[0]["payload"]
        assert payload["type"] == "bar"
        assert len(payload["days"]) == 7
        assert {"date", "covered", "count", "items"} <= set(payload["days"][0])


def test_task_overview_lists_the_current_run(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        data = ask(app, provider, "show_tasks", {})
        overviews = surface(data, "tasks")
        assert len(overviews) == 1
        items = overviews[0]["payload"]["items"]
        assert items and items[0]["label"] == "看看这些"
        assert overviews[0]["message"] == data["messages"][0]["id"]


def test_file_card_shows_metadata_only(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    (work / "说明.txt").write_text("五个字符。", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})
        data = ask(app, provider, "show_file", {"path": "说明.txt"})
        files = surface(data, "file")
        assert len(files) == 1
        payload = files[0]["payload"]
        assert payload["name"] == "说明.txt"
        assert payload["path"] == "说明.txt"
        assert payload["size"] == (work / "说明.txt").stat().st_size
        assert files[0]["actions"] == []


def test_file_card_refuses_paths_outside_the_workspace(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    outside = tmp_path / "outside.txt"
    outside.write_text("外部", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})
        data = ask(app, provider, "show_file", {"path": "../outside.txt"})
        assert surface(data, "file") == []
        assert data["messages"][-1]["body"] == "好的。"
