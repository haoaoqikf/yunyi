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
