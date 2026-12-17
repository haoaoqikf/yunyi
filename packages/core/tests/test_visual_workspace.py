from support import harness
from yunyi_core.storage import message
from yunyi_core.visual_workspace import compile_numeric_plan, existing_visual_workspace, numeric_chart_evidence


def chart(title, values):
    return {"type": "panel", "title": title, "layout": {
        "type": "chart", "kind": "bar", "title": title,
        "x": {"label": "年份"}, "y": {"label": title, "unit": "亿元"},
        "categories": ["2023", "2024"], "series": [{"label": "例子", "values": values}],
    }}


def test_known_results_relayout_without_a_model_and_no_stale_data(tmp_path, vault):
    from yunyi_core.service import Service
    app = Service(tmp_path / "data", lambda *_: None, vault)
    try:
        with app.store.connect() as db:
            old = message(db, "用户", "对比两家公司的结果。")
            cards = [chart("营收", [3, 4]), chart("经营现金流", [1, 2])]
            message(db, "云仪", "两项数据已核对。", reply_to=old, detail={"components": cards})
        out = app.send("把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。")
        reply = app.timeline()["messages"][-1]
        assert out["id"] == reply["reply_to"], reply
        assert reply["detail"]["visual_plan"] == ["营收", "经营现金流"]
        assert reply["detail"]["components"][1]["layout"]["series"][0]["values"] == [1, 2]
        with app.store.connect() as db:
            assert not db.execute("SELECT 1 FROM agent_run").fetchone()
            unrelated = message(db, "用户", "把另两家公司财务信息铺满到整个界面。")
            assert existing_visual_workspace(db, unrelated) is None
            newest = message(db, "用户", "把这些图表铺满界面。")
            assert existing_visual_workspace(db, newest) is None
    finally:
        app.close()


def test_visual_plan_pending_and_verified_parts_do_not_hide_text(tmp_path, vault):
    result = {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "营收", "layout": chart("营收", [5, 7])["layout"],
    }}
    plan = {"kind": "tool", "name": "plan_visual_workspace",
            "args": {"titles": ["营收", "净利润"], "opening": "营收有可核对的数据。"}}
    with harness(tmp_path, vault, steps=[plan, result, {"kind": "text", "text": "营收由五增至七。"}]) as (app, _):
        events = []
        app.chat.emit = lambda name, value: events.append((name, value))
        app.discovery.changed = lambda: None
        app.send("设计一页分析，先展示已知营收，之后补净利润。")
        reply = app.timeline()["messages"][-1]
        assert reply["detail"]["visual_plan"] == ["营收", "净利润"]
        assert "营收由五增至七" in reply["body"]
        frames = [frame for name, frame in events if name == "chat.stream"]
        assert any(f.get("visual_plan") == ["营收", "净利润"] and f["body"] and not f["components"] for f in frames)
        assert any(f.get("visual_plan") and f["body"] and f["components"] for f in frames)


INPUT = ("对比2023/2024/2025 年，单位亿元。甲公司营收 100/124/150，净利润 12/16/21，"
         "经营现金流 15/19/26；乙公司营收 88/99/115，净利润 8/11/14，经营现金流 10/13/17。")
LAYOUT = "把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。"


def plan_payload():
    return {"axis": 1, "charts": [
        {"title": title, "kind": "bar", "unit": "亿元", "series": [
            {"label": "甲公司", "ref": index}, {"label": "乙公司", "ref": index + 3},
        ]}
        for index, title in enumerate(("营收", "净利润", "经营现金流"), 2)
    ]}


def test_numeric_plan_references_original_values_not_model_values(store):
    with store.connect() as db:
        old = message(db, "用户", INPUT)
        message(db, "云仪", "收到。", reply_to=old)
        mid = message(db, "用户", LAYOUT, status="发送中")
        evidence = numeric_chart_evidence(db, mid)
    plan = plan_payload()
    cards = compile_numeric_plan(evidence, plan)
    assert len(cards) == 3
    assert cards[2]["layout"]["series"][1]["values"] == [10, 13, 17]
    plan["charts"][0]["series"][0]["ref"] = 5
    assert compile_numeric_plan(evidence, plan) is None
    plan = plan_payload()
    plan["charts"][0]["series"][0]["values"] = [1, 2, 3]
    assert compile_numeric_plan(evidence, plan) is None


def test_live_runtime_uses_short_read_only_plan_for_numeric_evidence(tmp_path, vault):
    import json

    with harness(tmp_path, vault, steps=[{"kind": "text", "text": json.dumps(plan_payload(), ensure_ascii=False)}]) as (app, provider):
        with app.store.connect() as db:
            previous = message(db, "用户", INPUT)
            message(db, "云仪", "收到。", reply_to=previous)
        app.discovery.changed = lambda: None
        result = app.send(LAYOUT)
        reply = app.timeline()["messages"][-1]
        assert reply["reply_to"] == result["id"], reply
        assert len(reply["detail"]["components"]) == 3
        requests = [entry["body"] for entry in provider.requests if LAYOUT in str(entry["body"])]
        assert len(requests) == 1
        assert not requests[0].get("tools")
        assert not requests[0].get("max_tokens") and not requests[0].get("max_completion_tokens")


def test_workspace_layout_does_not_offer_an_html_artifact(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "当前没有可核对的图表数据。"}]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(LAYOUT)
        request = next(entry["body"] for entry in provider.requests if entry["body"].get("stream"))
        names = {tool["function"]["name"] for tool in request.get("tools", [])}
        assert "plan_visual_workspace" in names
        assert "create_web_artifact" not in names


def test_numeric_plan_accepts_current_data_block_without_rewriting_it(store):
    with store.connect() as db:
        mid = message(db, "用户", INPUT + LAYOUT)
        evidence = numeric_chart_evidence(db, mid)
        assert evidence["message"] == mid
        charts = compile_numeric_plan(evidence, plan_payload())
        assert [chart["layout"]["series"][0]["values"] for chart in charts] == [
            [100, 124, 150], [12, 16, 21], [15, 19, 26],
        ]


def test_chart_request_with_explicit_no_lookup_still_uses_typed_route(tmp_path, vault):
    from yunyi_core.agent.prompt import external_data_forbidden, typed_visual_kind

    base = "用柱状图说明近五个月的变化。"
    assert typed_visual_kind(base) == "bar"
    for suffix in ("不联网。", "不要联网取数据。", "无需上网查数据。", "只使用我给定的数据。"):
        assert external_data_forbidden(base + suffix)
        assert typed_visual_kind(base + suffix) == "bar"
    assert not external_data_forbidden(base + "请联网获取数据。")
    assert typed_visual_kind(base + "请联网获取数据。") is None


def test_explicit_single_and_multiple_charts_do_not_call_the_model(tmp_path, vault):
    from yunyi_core.service import Service

    app = Service(tmp_path / "data", lambda *_: None, vault)
    try:
        def unexpected(*args, **kwargs):
            raise AssertionError("此处不得调用模型")
        app.chat.runtime.answer = unexpected
        app.chat.runtime.numeric_workspace = unexpected
        events = []
        app.chat.emit = lambda name, value: events.append((name, value))
        prompts = [
            ("周一12单、周二18单、周三24单，画柱状图，不联网。", [("bar", [12,18,24])]),
            ("用柱状图展示订单：周一12单、周二18单；用折线图展示退款：周一0单、周二2单。",
             [("bar", [12,18]), ("line", [0,2])]),
        ]
        for prompt, want in prompts:
            sent = app.send(prompt)
            reply = app.timeline()["messages"][-1]
            assert reply["reply_to"] == sent["id"]
            parts = reply["detail"]["components"]
            assert [(part["layout"]["kind"], part["layout"]["series"][0]["values"]) for part in parts] == want
            assert any(name == "chat.stream" and frame["question"] == sent["id"] and frame["components"]
                       for name, frame in events)
        with app.store.connect() as db:
            assert not db.execute("SELECT 1 FROM agent_run").fetchone()
    finally:
        app.close()


def test_current_numeric_plan_does_not_swallow_another_instruction(store):
    with store.connect() as db:
        assert numeric_chart_evidence(db, message(db, "用户", INPUT + "帮我发邮件。" + LAYOUT)) is None
        assert numeric_chart_evidence(db, message(db, "用户", INPUT[:-1] + "，保留原值并导出。" + LAYOUT)) is None
