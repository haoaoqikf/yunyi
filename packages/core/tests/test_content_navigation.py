import json

import pytest

from support import harness
from yunyi_core.content_navigation import http_url, plan_layout, select
from yunyi_core.errors import UserError
from yunyi_core.storage import message


def test_registered_html_and_recorded_url_open_without_model_or_new_file(tmp_path,vault):
    with harness(tmp_path,vault) as (app,provider):
        raw = b"<!doctype html><h1>Research</h1>"
        with app.store.connect() as db:
            source = message(db,"云仪","资料在 [报告](https://example.org/filing)。")
        ref = app.resources.register_for_message(source,raw,"Research.html",source="assistant")
        opened = app.handlers["workspace.open_content"](text="打开这个网页",kind="web",
            target={"kind":"resource","id":ref["id"],"version":ref["version"]})
        assert opened["target"]["resource"]["id"] == ref["id"]
        assert opened["placement"] == "temporary"
        assert app.resources.read(ref["id"],ref["version"]) == raw
        resolved = app.handlers["workspace.open_content"](text="打开刚才的网页",kind="web",placement="compare",
            target={"kind":"web","url":"https://example.org/filing","source":source})
        assert resolved["placement"] == "compare"
        assert resolved["target"]["url"] == "https://example.org/filing"
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM resource_version").fetchone()[0] == 1
            assert db.execute("SELECT COUNT(*) FROM agent_run").fetchone()[0] == 0
        assert not provider.requests
        assert app.timeline()["messages"][-1]["detail"]["content_url"] == "https://example.org/filing"
        with pytest.raises(UserError):
            app.handlers["workspace.open_content"](text="打开网页",target={
                "kind":"web","url":"https://example.org/unknown","source":source})


def test_model_can_only_select_known_content_and_closed_layout():
    target = {"kind":"web","url":"https://example.org/known"}
    options = [(target,"已保存网页",27,"2026-12-14 10:00:00")]
    assert select(lambda _: '{"index":1,"placement":"compare"}',"并排看",options,"temporary") == (target,"compare")
    assert select(lambda _: '{"index":2,"placement":"compare"}',"并排看",options,"temporary") == (None,"temporary")
    assert select(lambda _: '{"index":1,"placement":{"url":"https://example.org/elsewhere"}}',
                  "并排看",options,"temporary") == (target,"temporary")
    assert select(lambda _: '{"url":"https://example.org/elsewhere"}',"打开",options,"temporary") == (None,"temporary")
    assert plan_layout(lambda _: "stack","重新安排布局","compare") == {"edit":"stack"}
    assert plan_layout(lambda _: "delete","重新安排布局","compare") == {"edit":None}


@pytest.mark.parametrize("url",["file:///C:/tmp/report.html","javascript:alert(1)","https://a:b@example.org/",
                               "https://example.org/\n","https://example.org\\@example.test"])
def test_external_target_validation(url):
    assert http_url(url) is None


def test_known_content_limits_count_unique_versions_of_the_requested_type(tmp_path, vault, monkeypatch):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        with app.store.connect() as db:
            doc_source = message(db, "云仪", "旧报告")
            older_source = message(db, "云仪", "原始指标")
            newer_source = message(db, "云仪", "后续数据")
        doc = app.resources.register_for_message(doc_source, b"notes", "报告.txt")
        older = app.resources.register_for_message(older_source, b"x,y\n1,2", "原始指标.CSV")
        latest = app.resources.register_for_message(newer_source, b"x,y\n4,5", "后续数据.csv")
        opener = app.handlers["workspace.open_content"]
        target = {"kind": "resource", "id": latest["id"], "version": latest["version"]}
        for _ in range(64):
            reopened = opener(text="打开这个表格", kind="table", target=target)

        tables = opener(text="找以前的表格", kind="table")["choices"]
        assert [(c["target"]["resource"]["id"], c["source"]) for c in tables] == [
            (latest["id"], reopened["id"]), (older["id"], older_source),
        ]
        docs = opener(text="找以前的报告", kind="document")["choices"]
        assert [(c["target"]["resource"]["id"], c["source"]) for c in docs] == [
            (doc["id"], doc_source),
        ]
        with app.store.connect() as db:
            website = message(db, "云仪", "原文在 [报告](https://example.org/source)。")
        sources = opener(text="右边打开原文", kind="source", placement="compare")["choices"]
        assert [(c["label"], c["source"]) for c in sources][:2] == [
            ("https://example.org/source", website), ("后续数据.csv", reopened["id"]),
        ]
        assert opener(text="右边打开原文", kind="source", placement="compare", target=target)["placement"] == "compare"
        first = tables[1]["target"]["resource"]
        reopened = opener(text="打开原始指标", kind="table",
                          target={"kind": "resource", "id": first["id"], "version": first["version"]})
        assert reopened["target"]["resource"] == first
        assert app.resources.read(first["id"], first["version"]) == b"x,y\n1,2"
    finally:
        app.close()


def test_reopen_saved_web_preview_after_original_link_ages_out_and_restart(tmp_path, vault):
    from yunyi_core.service import Service

    def open_app():
        return Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)

    app = open_app()
    original_url = "https://example.org/old/filing?version=1"
    try:
        with app.store.connect() as db:
            source = message(db, "云仪", f"原始链接：[财报]({original_url})。")
            for i in range(36):
                message(db, "用户", f"随后讨论 {i}")
            fake = message(db, "云仪", "无链接内容", detail={
                "navigation": "content", "content_url": "https://example.org/unverified",
            })
        restored = app.handlers["workspace.open_content"](
            text="对照打开这个资料", kind="web", placement="compare",
            target={"kind": "web", "url": original_url, "source": source},
        )
        app.close()
        app = open_app()
        opener = app.handlers["workspace.open_content"]
        choices = opener(text="看看刚才打开的网页", kind="web")["choices"]
        assert [(item["label"], item["source"]) for item in choices] == [(original_url, restored["id"])]
        assert opener(text="继续并排查看", kind="web", placement="compare",
                      target={**choices[0]["target"], "source": choices[0]["source"]})["target"] == restored["target"]
        with pytest.raises(UserError, match="明确出现"):
            opener(text="打开网页", kind="web", target={
                "kind": "web", "url": "https://example.org/unverified", "source": fake,
            })
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM agent_run").fetchone()[0] == 0
    finally:
        app.close()
