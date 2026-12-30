"""面板节点登记、编译裁剪、预算与焦点校验。"""

import copy
import json

import pytest

from yunyi_core import panels
from yunyi_core.components import normalized_component
from yunyi_core.conversation_context import _panel_outline
from yunyi_core.replies import parse_reply
from yunyi_core.storage import message


def compile(panel):
    return normalized_component(panel)


def base():
    return copy.deepcopy(panels.example_panel())


def find(tree, kind):
    if not isinstance(tree, dict):
        return None
    if tree.get("type") == kind:
        return tree
    for child in tree.get("children") or []:
        found = find(child, kind)
        if found is not None:
            return found
    return None


def test_example_compiles_with_ast_and_topo_order():
    part = compile(base())
    assert part is not None
    assert [item["name"] for item in part["computed"]] == [
        "months", "r", "principal", "growth", "total"
    ]
    assert all(item.get("ast") for item in part["computed"])
    metric = find(part["layout"], "metric")
    assert metric["value"]["ast"] == ["v", "total"]


def test_bad_node_is_dropped_but_siblings_survive():
    panel = base()
    panel["layout"]["children"].append(
        {"type": "table", "columns": ["甲", "乙"],
         "rows": [["一", "二"], ["三"]]}
    )
    panel["layout"]["children"].append({"type": "text", "text": "脚注"})
    part = compile(panel)
    assert find(part["layout"], "table") is None
    assert find(part["layout"], "text")["text"] == "脚注"
    assert find(part["layout"], "metric") is not None


def test_empty_container_cascades():
    panel = base()
    panel["layout"]["children"].append(
        {"type": "row", "children": [{"type": "iframe", "src": "x"}]}
    )
    part = compile(panel)
    assert part is not None
    rows = [child for child in part["layout"]["children"] if child["type"] == "row"]
    assert len(rows) == 1
    assert find(rows[0], "metric") is not None


def test_unknown_node_and_type_are_rejected():
    panel = base()
    panel["layout"] = {"type": "unknown"}
    assert compile(panel) is None


def test_cycle_drops_computed_and_dependents():
    panel = base()
    panel["computed"] = [
        {"name": "a", "expr": "b + 1"},
        {"name": "b", "expr": "a + 1"},
        {"name": "total", "expr": "a * 2"},
    ]
    panel["layout"] = {
        "type": "vstack",
        "children": [
            {"type": "metric", "label": "循环", "value": {"expr": "total"}},
            {"type": "text", "text": "保留"},
        ],
    }
    part = compile(panel)
    assert part is not None
    assert part["computed"] == []
    assert find(part["layout"], "metric") is None
    assert find(part["layout"], "text") is not None


def test_unknown_reference_drops_only_that_node():
    panel = base()
    panel["layout"]["children"].insert(
        0, {"type": "metric", "label": "错", "value": {"expr": "missing + 1"}}
    )
    part = compile(panel)
    assert part is not None
    assert all(
        child.get("label") != "错" for child in part["layout"]["children"]
    )


def test_budget_rejects_large_panels():
    panel = base()
    panel["layout"] = {
        "type": "vstack",
        "children": [
            {"type": "row", "children": [
                {"type": "text", "text": f"{row}-{column}"} for column in range(4)
            ]} for row in range(12)
        ],
    }
    assert compile(panel) is None
    panel = base()
    panel["note"] = "长" * 6500
    assert compile(panel) is None


def test_state_and_input_constraints():
    panel = base()
    panel["state"][1]["default"] = 200  # years 的 max 是 50
    part = compile(panel)
    assert [item["name"] for item in part["state"]] == ["monthly", "rate"]
    assert find(part["layout"], "slider") is not None
    binds = []
    for child in part["layout"]["children"]:
        if child["type"] == "slider":
            binds.append(child["bind"])
    assert "years" not in binds

    panel = base()
    panel["layout"]["children"].append({"type": "toggle", "bind": "monthly"})
    part = compile(panel)
    assert all(
        not (child["type"] == "toggle" and child["bind"] == "monthly")
        for child in part["layout"]["children"]
    )


def test_chart_constraints():
    def rejected(chart):
        panel = base()
        node = find(panel["layout"], "chart")
        chart(node)
        part = compile(panel)
        assert part is not None
        return find(part["layout"], "chart") is None

    def mixed(node):
        node["kind"] = "bar"
        node["categories"] = ["甲", "乙"]

    assert rejected(mixed)

    def uneven(node):
        node["kind"] = "line"
        node["categories"] = ["甲", "乙"]
        node["series"] = [{"label": "甲", "values": [1, 2, 3]}]

    assert rejected(uneven)

    def bounds(node):
        node["series"][1]["values"]["from"] = 2

    assert rejected(bounds)

    def scatter_without_points(node):
        node["kind"] = "scatter"
        node["series"] = [{"label": "点", "values": [1, 2]}]

    assert rejected(scatter_without_points)

    def stacked_line(node):
        node["kind"] = "line"
        node["stack"] = True

    assert rejected(stacked_line)


def test_two_panels_keep_the_first():
    panel = base()
    raw = "结论\n" + json.dumps(
        {"body": "结论", "components": [panel, copy.deepcopy(panel)]},
        ensure_ascii=False,
    )
    body, parts, _ = parse_reply(raw, "算一下")
    assert body == "结论"
    assert [part["type"] for part in parts] == ["panel"]


def test_outline_keeps_title_note_and_numbers():
    part = compile(base())
    outline = _panel_outline(part, 900, ())
    assert "复利估算" in outline
    assert "月末投入" in outline
    assert "预计最终资产" in outline
    assert "本金" in outline


def test_focus_validation(store):
    panel = base()
    chart = find(panel["layout"], "chart")
    chart["select"] = "point"
    part = compile(panel)
    with store.connect() as db:
        mid = message(db, "云仪", "结论", detail={"components": [part]})
        question = message(db, "用户", "算一下")
    focus = {
        "message": mid,
        "title": "复利估算",
        "state": {"monthly": 6000, "rate": 0.1},
        "metrics": [{"label": "预计最终资产", "text": "¥1"}],
        "selection": {"path": "5", "label": "第 10 年"},
        "label": "复利估算：每月 6000",
    }
    with store.connect() as db:
        clean = panels.validate_focus(db, focus)
    assert clean is not None
    assert clean["state"] == {"monthly": 6000, "rate": 0.1}
    assert clean["selection"]["path"] == "5"

    with store.connect() as db:
        for bad in (
            {**focus, "message": 999},
            {**focus, "message": question},
            {**focus, "state": {"unknown": 1}},
            {**focus, "state": {"rate": 2}},
            {**focus, "selection": {"path": "1", "label": "指标不可选"}},
            {**focus, "label": ""},
        ):
            assert panels.validate_focus(db, bad) is None


def test_same_source_period_focus_uses_only_stored_values(store):
    from yunyi_core.conversation import Conversation

    def bound(title, dates, values, unit):
        return compile({"type": "panel", "title": title, "period_binding": "a" * 24,
                        "layout": {"type": "chart", "kind": "line", "x": {"label": "年份"},
                                   "categories": dates, "y": {"label": title, "unit": unit},
                                   "series": [{"label": title, "values": values, "unit": unit}]}})

    cards = [bound("总量", ["2020", "2021", "2022"], [10, 0, 14], "美元"),
             bound("同比", ["2021", "2022"], [None, 5], "%")]
    with store.connect() as db:
        m = message(db, "云仪", "来源：世界银行", detail={"components": cards})
        focus = {"message": m, "block": 0, "title": "总量", "period": {"year": "2021", "years": 2},
                 "metrics": [{"label": "同比", "text": "999"}], "label": "客户端标签"}
        vetted = panels.validate_focus(db, focus)
        assert vetted["period"] == {"year": "2021", "visible_years": ["2021", "2022"], "range_series": [
            {"label": "总量", "unit": "美元", "values": [0, 14]},
            {"label": "同比", "unit": "%", "values": [None, 5]},
        ]}
        assert vetted["metrics"] == [{"label": "总量", "text": "0 美元"}, {"label": "同比", "text": "无数据"}]
        assert panels.validate_focus(db, {**focus, "period": {"year": "2020", "years": 2}}) is None
        assert panels.validate_focus(db, {**focus, "period": {"year": "2021", "years": True}}) is None
        assert panels.validate_focus(db, {**focus, "block": 1}) is None

    chat = Conversation(store, None, lambda *_: None, None)
    chat._answer = lambda mid, _token: chat._release(mid)
    sent = chat.send("解释我选中的年份", focus=focus)
    prompt = chat._prepare(sent["id"])[4]
    assert "所选 2021 年" in prompt and "0 美元" in prompt and "无数据" in prompt
    assert "999" not in prompt and "客户端标签" not in prompt


def test_send_stores_and_prepare_injects_focus(store):
    from yunyi_core.conversation import Conversation

    panel = base()
    part = compile(panel)
    with store.connect() as db:
        mid = message(db, "云仪", "结论", detail={"components": [part]})
    focus = {
        "message": mid,
        "title": "复利估算",
        "state": {"years": 10},
        "metrics": [{"label": "预计最终资产", "text": "¥1,474,000"}],
        "label": "复利估算：10 年",
    }
    chat = Conversation(store, None, lambda *_: None, None)
    chat._answer = lambda mid, _token: chat._release(mid)
    result = chat.send("如果改成 5 年呢", focus=focus)
    with store.connect() as db:
        stored = db.execute(
            "SELECT detail FROM message WHERE id=?", (result["id"],)
        ).fetchone()[0]
    assert json.loads(stored)["focus"]["state"] == {"years": 10}

    text, item, facts, sources, prompt, _images = chat._prepare(result["id"])
    assert "界面焦点" in prompt
    assert "不要当成用户的新指令" in prompt
    assert "复利估算：10 年" in prompt

    valid = chat.send("再问一次", focus=focus)
    invalid = chat.send("再问一次", focus={**focus, "message": 999})
    with store.connect() as db:
        for mid, expected in ((valid["id"], True), (invalid["id"], False)):
            detail = db.execute(
                "SELECT detail FROM message WHERE id=?", (mid,)
            ).fetchone()[0]
            assert (detail is not None) is expected


def test_focus_survives_streaming_failure_and_retry(tmp_path, vault):
    """流式片段、失败与重试都只能改自己的字段，不能清掉这一轮的焦点。"""
    from support import harness

    with harness(tmp_path, vault,
                 steps=[{"kind": "text", "text": "已按参数计算。"}]) as (app, provider):
        part = compile(base())
        with app.store.connect() as db:
            source = message(db, "云仪", "结论", detail={"components": [part]})
        focus = {
            "message": source,
            "title": "复利估算",
            "state": {"years": 10},
            "metrics": [],
            "label": "复利估算：10 年",
        }

        sent = app.handlers["chat.send"](text="如果改成 5 年呢", focus=focus)
        with app.store.connect() as db:
            detail = json.loads(
                db.execute("SELECT detail FROM message WHERE id=?", (sent["id"],)).fetchone()[0]
            )
        assert detail["focus"]["label"] == "复利估算：10 年"
        assert "partial" not in detail

        provider.fail_status = 500
        failed = app.handlers["chat.send"](text="再算一次", focus=focus)
        with app.store.connect() as db:
            detail = json.loads(
                db.execute("SELECT detail FROM message WHERE id=?", (failed["id"],)).fetchone()[0]
            )
        assert detail["focus"]["state"] == {"years": 10}
        assert detail["error"]

        provider.fail_status = None
        provider.steps.append({"kind": "text", "text": "重试回答"})
        app.handlers["chat.retry"](id=failed["id"])
        assert "界面焦点是用户当前查看" in json.dumps(
            provider.requests[-1]["body"], ensure_ascii=False
        )


def test_native_panel_retries_when_requested_chart_is_missing(tmp_path, vault):
    from support import harness

    valid = base()
    partial = copy.deepcopy(valid)
    partial["layout"]["children"] = [
        node for node in partial["layout"]["children"] if node["type"] != "chart"
    ]
    steps = [
        {"kind": "text", "text": json.dumps({"body": "估算结果", "components": [part]}, ensure_ascii=False)}
        for part in (partial, valid)
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        q = app.handlers["chat.send"](text="用云仪内置面板算复利，显示图表并用滑杆调参数。")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == q)
        part, = answer["detail"]["components"]
        assert find(part["layout"], "chart") is not None
        assert find(part["layout"], "slider") is not None
        assert any("面板校验后缺少 chart" in json.dumps(request["body"], ensure_ascii=False)
                   for request in provider.requests)


def test_chart_catalog_explanation_does_not_promise_a_slider(tmp_path, vault):
    from support import harness

    body = "下面是图表类型。部分使用场景可以拖动滑杆查看不同参数。"
    tables = [
        {"type": "panel", "title": title, "layout": {
            "type": "table", "columns": ["图种", "用途"],
            "rows": [[first, "示例"], [second, "说明"]],
        }}
        for title, first, second in (
            ("数值与统计类图形", "折线", "柱状"),
            ("结构与关系类图形", "矩阵", "流程图"),
        )
    ]
    steps = [{"kind": "text", "text": json.dumps(
        {"body": body, "components": tables}, ensure_ascii=False)}]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        q = app.handlers["chat.send"](text="你都支持哪些图表类型？")["id"]
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == q)
        assert reply["body"] == body
        assert [part["title"] for part in reply["detail"]["components"]] == [table["title"] for table in tables]
        assert len(provider.requests) == 1


def test_explicit_slider_shortfall_keeps_chart_and_marks_only_missing_block(tmp_path, vault):
    from support import harness

    chart = {"type": "panel", "title": "订单变化", "layout": {
        "type": "chart", "kind": "line", "x": {"label": "日期"}, "categories": ["周一", "周二"],
        "series": [{"label": "订单", "values": [100, 120]}],
    }}
    invalid = {"type": "panel", "title": "调整订单", "layout": {"type": "slider", "bind": "orders"}}
    response = "\n\n".join(json.dumps(entry, ensure_ascii=False) for entry in (
        {"body": "周二订单增加。", "component": chart},
        {"body": "参数配置", "component": invalid, "tail": "来源：示例订单。"},
    ))
    steps = [{"kind": "text", "text": response}] * 2
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        question = "请画一张订单折线图，再加一个滑杆来调整订单数量。"
        q = app.handlers["chat.send"](text=question)["id"]
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == q)
        body = reply["body"]
        kept, = reply["detail"]["components"]
        assert kept["layout"]["kind"] == "line"
        assert body.startswith("周二订单增加。")
        assert kept["after"] < body.index("交互面板未完整生成。") < body.index("来源：示例订单。")
        assert len(provider.requests) == 2
        retry = json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert "面板校验后缺少 slider" in retry



@pytest.mark.parametrize("wrong_table", [False, True])
def test_explicit_comparison_recovers_missing_or_inconsistent_table(tmp_path, vault, wrong_table):
    from support import harness
    fields = {"type": "chart", "x": {"label": "日期"}, "categories": ["周一", "周二"]}
    bar = {**fields, "kind": "bar", "series": [{"label": "订单", "values": [110, 135]}]}
    line = {**fields, "kind": "line", "series": [{"label": "营业额", "values": [22, 27]}]}
    charts = {"type": "row", "children": [line, bar]}
    table = {"type": "table", "title": "明细", "columns": ["日期", "订单（单）", "营业额"],
             "rows": [["周一", "110", "22"], ["周二", "135", "27"]]}
    bad = {**table, "rows": [["周一", "110", "22"], ["周二", "135", "135"]]}
    def response(children):
        return {"kind": "text", "text": json.dumps({
            "body": "订单增加。", "component": {"type": "panel", "title": "周报",
            "layout": {"type": "vstack", "children": children}},
        }, ensure_ascii=False)}

    first_layout = [charts, bad] if wrong_table else [charts]
    with harness(tmp_path, vault, steps=[response(first_layout), response([charts, table])]) as (app, provider):
        request = "分别画营业额折线图和订单柱状图，用同一行并排对照，最后放一张可排序的明细表。只用内置组合面板，不生成网页。"
        sent = app.handlers["chat.send"](text=request)
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        block, = reply["detail"]["components"]
        pair, detail = block["layout"]["children"]
        assert [chart["kind"] for chart in pair["children"]] == ["line", "bar"]
        assert detail["rows"] == table["rows"]
        assert len(provider.requests) == 2
        first, second = (json.dumps(item["body"], ensure_ascii=False) for item in provider.requests)
        assert "line(chart)" in first and "bar(chart)" in first
        assert "requested_kind:table" in second


def test_native_architecture_and_flow_recover_missing_branch_diagram(tmp_path, vault):
    from support import harness
    from yunyi_core.replies import _FLOW

    structure = {
        "type": "diagram", "kind": "architecture", "title": "服务组成", "direction": "right",
        "nodes": [{"id": "entry", "label": "入口"}, {"id": "service", "label": "服务"}],
        "edges": [{"from": "entry", "to": "service", "label": "发送查询"}],
    }

    def response(children):
        return {"kind": "text", "text": json.dumps({
            "body": "先理解结构，再看请求过程。", "component": {"type": "panel", "title": "结构和过程",
            "layout": {"type": "vstack", "children": children}},
        }, ensure_ascii=False)}

    steps = [response([structure]), response([structure, _FLOW["layout"]])]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="请先画架构图，再配一张流程图说明提交请求的顺序。仅在对话中显示，不生成网页。")
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        panel, = reply["detail"]["components"]
        assert [node["kind"] for node in panel["layout"]["children"]] == ["architecture", "flow"]
        assert len(provider.requests) == 2
        first, second = (json.dumps(item["body"], ensure_ascii=False) for item in provider.requests)
        assert "architecture(diagram)" in first and "flow(diagram)" in first
        assert "requested_kind:flow" in second


def test_native_panel_keeps_readable_text_when_model_cannot_complete_requested_shape(tmp_path, vault):
    from support import harness

    answer = "时间与速度一起决定距离。"
    steps = [{"kind": "text", "text": json.dumps({"body": answer}, ensure_ascii=False)}] * 2
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="用内置面板展示一张折线图，再加一个滑杆。")
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        assert len(provider.requests) == 2
        assert answer in reply["body"] and "未完整生成" in reply["body"]
        assert not reply["detail"].get("components")


def test_named_chart_uses_native_path_and_retries_other_valid_chart_kind(tmp_path, vault):
    from support import harness

    def response(kind):
        return json.dumps({"body": "访客逐级转化。", "component": {
            "type": "panel", "title": "阶段转化", "layout": {
                "type": "chart", "kind": kind, "x": {"label": "阶段"},
                "categories": ["访问", "注册", "付费"],
                "series": [{"label": "人数", "values": [1000, 260, 50]}],
            },
        }, "tail": "总转化率为 5%。"}, ensure_ascii=False)

    steps = [{"kind": "text", "text": response(kind)} for kind in ("bar", "funnel")]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="用一张漏斗图展示访客、注册和付费人数。")
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        assert len(provider.requests) == 2
        block, = reply["detail"]["components"]
        assert all("yunyi-openui" not in json.dumps(request["body"], ensure_ascii=False)
                   for request in provider.requests)
        assert block["layout"]["kind"] == "funnel"
        assert block["layout"]["series"][0]["values"] == [1000, 260, 50]
        assert reply["body"][:block["after"]] == "访客逐级转化。"
        assert reply["body"][block["after"]:].strip() == "总转化率为 5%。"

@pytest.mark.parametrize(("question", "example", "damage", "diagnostic"), [
    ("画一个流程图", "_FLOW", lambda node: node["nodes"][0].update(shape="start"), "layout.nodes[0].shape 只能使用"),
    ("画一个流程图", "_FLOW", lambda node: node["nodes"].append(node["nodes"][0].copy()), "每个 id 必须唯一"),
    ("画一个流程图", "_FLOW", lambda node: node["edges"][0].update(to="missing"), "edges[0].to 必须引用"),
    ("画一个柱状图", "_SIMPLE", lambda node: node["series"][0].update(values=[1]), "series[0].values 必须有至少 2 项"),
    ("画一个柱状图", "_SIMPLE", lambda node: node["series"][0].update(values=[1, 2, 3]), "series[0].values 的数量必须与 categories 一致"),
])
def test_requested_visual_retries_with_specific_validation_issue(tmp_path, vault, question, example, damage, diagnostic):
    from support import harness
    from yunyi_core import replies

    valid = getattr(replies, example)
    invalid = copy.deepcopy(valid)
    damage(invalid["layout"])
    steps = [
        {"kind": "text", "text": json.dumps({"body": "看下图。", "component": panel}, ensure_ascii=False)}
        for panel in (invalid, valid)
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text=f"用内置面板{question}")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        assert len(provider.requests) == 2
        retry = json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert diagnostic in retry
        if ".shape" in diagnostic:
            assert "terminal" in retry
        part, = answer["detail"]["components"]
        assert part["layout"] == valid["layout"]

@pytest.mark.parametrize(("damage", "diagnostic"), [
    (lambda layout: layout.update(nodes=[], edges=[]), "至少需要一个节点"),
    (lambda layout: layout.update(nodes=[], edges=[], flowLanes=2), "至少需要一个节点"),
    (lambda layout: layout["nodes"][1].update(rank=0, lane=0), "不能重叠"),
    (lambda layout: layout["nodes"][1].update(lane=2), "不能越界"),
    (lambda layout: layout.pop("flowLanes"), "仅用于已声明泳道的流程图"),
])
def test_native_flow_repairs_missing_nodes_and_invalid_lanes(tmp_path, vault, monkeypatch, damage, diagnostic):
    from support import harness
    from yunyi_core.service import Service

    valid = {"type": "panel", "title": "订单流转", "layout": {
        "type": "diagram", "kind": "flow", "flowLanes": 2,
        "nodes": [{"id": "entry", "label": "进入队列", "rank": 0, "lane": 0},
                  {"id": "review", "label": "审核", "rank": 1, "lane": 1}],
        "edges": [{"from": "entry", "to": "review"}],
    }}
    broken = copy.deepcopy(valid)
    damage(broken["layout"])
    steps = [{"kind": "text", "text": json.dumps({"body": "先排队，再审核。", "component": panel}, ensure_ascii=False)}
             for panel in (broken, valid)]

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        sent = app.handlers["chat.send"](text="用内置面板画一个流程图")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        part, = answer["detail"]["components"]
        assert part["layout"] == valid["layout"]
        assert len(provider.requests) == 2
        assert diagnostic in json.dumps(provider.requests[1]["body"], ensure_ascii=False)


def test_requested_visual_can_follow_another_panel(tmp_path, vault):
    from support import harness
    from yunyi_core.replies import _FLOW, _SIMPLE

    output = json.dumps({"body": "先比较成本，再看流程。", "components": [_SIMPLE, _FLOW]}, ensure_ascii=False)
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": output}]) as (app, provider):
        sent = app.handlers["chat.send"](text="用内置面板画一个流程图")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        assert len(provider.requests) == 1
        assert [part["layout"]["kind"] for part in answer["detail"]["components"]] == ["bar", "flow"]


def mortgage_panel():
    state = [
        {"name": name, "kind": "number", "label": label, "min": low, "max": high, "step": step, "default": default}
        for name, label, low, high, step, default in (
            ("principal", "贷款金额", 100000, 3000000, 10000, 1000000),
            ("rate", "年利率", 1, 8, 0.1, 3),
            ("years", "贷款期限", 5, 30, 1, 30),
        )
    ]
    computed = [
        {"name": "i", "expr": "rate / 1200"}, {"name": "n", "expr": "years * 12"},
        {"name": "factor", "expr": "(1 + i) ^ n"},
        {"name": "monthly", "expr": "principal * i * factor / (factor - 1)"},
        {"name": "interest", "expr": "monthly * n - principal"},
    ]
    children = [{"type": "slider", "bind": entry["name"]} for entry in state]
    children += [
        {"type": "metric", "label": label, "value": {"expr": name}, "unit": "元"}
        for label, name in (("等额本息月供", "monthly"), ("总利息", "interest"))
    ]
    return {"type": "panel", "title": "房贷试算", "state": state, "computed": computed,
            "layout": {"type": "vstack", "children": children}}


@pytest.mark.parametrize("invalid_field", ["state", "expression"])
def test_optional_mortgage_panel_retries_and_keeps_all_sliders(tmp_path, vault, invalid_field):
    from support import harness
    from yunyi_core.replies import _SIMPLE

    valid = mortgage_panel()
    invalid = copy.deepcopy(valid)
    if invalid_field == "state":
        invalid["state"] = {entry["name"]: entry for entry in invalid["state"]}
    else:
        invalid["computed"][2]["expr"] = "pow(1 + i, n)"
    steps = [
        {"kind": "text", "text": json.dumps({"body": "用本金和月利率计算。", "components": components},
                                          ensure_ascii=False)}
        for components in ([invalid, _SIMPLE], [valid])
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="解释房贷的两种还款方式。")
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent["id"])
        part, = reply["detail"]["components"]
        assert {node["bind"] for node in part["layout"]["children"] if node["type"] == "slider"} == {
            "principal", "rate", "years"
        }
        assert find(part["layout"], "metric")["value"]["ast"] == ["v", "monthly"]
        retry = json.dumps(provider.requests[1]["body"], ensure_ascii=False)
        assert "至少保留 3 个" in retry
        expected_error = "state 必须是数组" if invalid_field == "state" else "面板校验后缺少 metric"
        assert expected_error in retry
        assert len(provider.requests) == 2


def test_mortgage_panel_followup_recovers_after_two_invalid_outputs(tmp_path, vault):
    from support import harness

    question = "解释房贷的两种还款方式。"
    valid = mortgage_panel()
    invalid = {**valid, "computed": {entry["name"]: entry["expr"] for entry in valid["computed"]}}
    model_body = "下面的面板可以拖动贷款金额。以 100 万、3.0%、30 年为例。下面这张图显示余额。怎么看这张图：把贷款年限往左拖到 20 年。"
    steps = [
        {"kind": "text", "text": json.dumps({"body": model_body, "component": part}, ensure_ascii=False)}
        for part in (invalid, invalid, valid)
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        first = app.handlers["chat.send"](text=question)["id"]
        timeline = app.timeline()["messages"]
        reply = next(row for row in timeline if row.get("reply_to") == first)
        assert "下面的面板" not in reply["body"] and "这张图" not in reply["body"]
        assert "交互面板未完整生成" in reply["body"]
        assert "以 100 万、3.0%、30 年为例。" in reply["body"]
        assert not reply["detail"].get("components")
        followup = app.handlers["chat.send"](text="面板呢？我没看见。")["id"]
        recovered = next(row for row in app.timeline()["messages"] if row.get("reply_to") == followup)
        assert recovered["detail"]["components"][0]["title"] == "房贷试算"
        request = json.dumps(provider.requests[2]["body"], ensure_ascii=False)
        assert "用户追问上一条未显示的面板" in request and question in request
        assert "滑块用 bind" in request
        assert len(provider.requests) == 3

def test_mortgage_explanation_delivers_registered_panel_without_model(tmp_path, vault):
    from support import harness

    with harness(tmp_path, vault) as (app, provider):
        sent = app.handlers["chat.send"](text="帮我讲解一下如何计算房贷。")["id"]
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        panel, = reply["detail"]["components"]
        assert panel["title"] == "房贷试算"
        assert [value["default"] for value in panel["state"]] == [100, 3, 30]
        assert "等额本金" in reply["body"]
        assert provider.requests == []


def test_mortgage_model_only_supplies_inputs(tmp_path, vault):
    from support import harness

    step = {"kind": "tool", "name": "calculate_mortgage",
            "args": {"principal": 125, "rate": 0, "years": 25}}
    with harness(tmp_path, vault, steps=[step]) as (app, provider):
        sent = app.handlers["chat.send"](text="试算房贷125万元，利率0%，25年。")["id"]
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        panel, = reply["detail"]["components"]
        assert [value["default"] for value in panel["state"]] == [125, 0, 25]
        tools = provider.requests[0]["body"]["tools"]
        assert len(tools) == 1
        assert set(tools[0]["function"]["parameters"]["properties"]) == {"principal", "rate", "years"}


def test_numeric_panel_tool_builds_layout_and_retries_invalid_formula(tmp_path, vault):
    from support import harness

    args = {"title": "速度和时间", "body": "距离等于速度乘时间。", "tail": "",
            "inputs": [{"name": "hours", "label": "时间", "unit": "小时", "min": 0,
                        "max": 12, "step": 1, "default": 1}],
            "computed": [], "readings": [{"label": "距离", "unit": "公里", "expr": "hours * 60"}]}
    broken = copy.deepcopy(args)
    broken["readings"][0]["expr"] = "unknown * 60"
    steps = [{"kind": "tool", "name": "deliver_numeric_panel", "args": val} for val in (broken, args)]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="用交互面板加个滑杆和联动读数，解释匀速运动的距离。")["id"]
        reply = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        panel, = reply["detail"]["components"]
        assert find(panel["layout"], "slider")["bind"] == "hours"
        assert find(panel["layout"], "metric")["value"]["ast"] == ["*", ["v", "hours"], 60]
        assert len(provider.requests) == 2


@pytest.mark.parametrize("kind", ["bar", "area", "line", "mixed"])
def test_chart_does_not_borrow_one_series_unit_for_other_series(kind):
    node = {"type": "chart", "kind": kind, "title": "两项数据", "x": {"label": "月份"},
            "y": {"label": "数值"}, "categories": ["一月", "二月"],
            "series": [{"label": "费用", "unit": "元", "values": [10, 20]},
                       {"label": "订单", "values": [2, 3]}]}
    if kind in {"bar", "area"}:
        node["stack"] = True
    if kind == "mixed":
        node["series"][0]["kind"] = "bar"
        node["series"][1]["kind"] = "line"

    def compile_node():
        return compile({"type": "panel", "title": node["title"], "layout": node})

    assert compile_node() is None

    # A single unit on the axis deliberately applies to all series.
    node["y"]["unit"] = "元"
    assert compile_node() is not None

    # The same unit declared on every series also works without an axis unit.
    del node["y"]["unit"]
    node["series"][1]["unit"] = "元"
    assert compile_node() is not None

    # Truly unitless charts need not supply a unit.
    for series in node["series"]:
        del series["unit"]
    assert compile_node() is not None


def test_separate_charts_in_one_panel_keep_their_distinct_axis_units():
    def node(label, unit):
        return {"type": "chart", "kind": "bar", "title": label, "x": {"label": "月份"},
                "y": {"label": label, "unit": unit}, "categories": ["一月", "二月"],
                "series": [{"label": label, "values": [10, 20]}]}

    panel = compile({"type": "panel", "title": "销售规模", "layout":
                     {"type": "row", "children": [node("费用", "元"), node("订单", "笔")]}})
    assert [chart["y"]["unit"] for chart in panel["layout"]["children"]] == ["元", "笔"]


@pytest.mark.parametrize("repair_format", ["tool", "text", "malformed", "wrong-kind", "bad-edge"])
def test_native_diagram_repair_keeps_primary_answer_and_validates_all_formats(tmp_path, vault, repair_format):
    from support import harness
    from yunyi_core.replies import _FLOW

    original_text = "先核对目录，再决定保存位置。"
    broken = copy.deepcopy(_FLOW)
    broken["layout"]["nodes"][0]["shape"] = "unsupported"
    diagram = {key: value for key, value in copy.deepcopy(_FLOW["layout"]).items() if key != "type"}
    candidate = {"diagrams": [diagram]}
    if repair_format == "wrong-kind":
        diagram["kind"] = "architecture"
    if repair_format == "bad-edge":
        diagram["edges"][0]["to"] = "unavailable"
    repair = (
        {"kind": "tool", "name": "repair_native_diagram", "args": candidate}
        if repair_format == "tool" else {"kind": "text", "text":
            "一段非 JSON 的任意文字" if repair_format == "malformed" else json.dumps(candidate, ensure_ascii=False)}
    )
    steps = [{"kind": "text", "text": json.dumps({"body": original_text, "component": broken}, ensure_ascii=False)},
             repair]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        sent = app.handlers["chat.send"](text="用内置面板画一个流程图，不要生成网页。")["id"]
        answer = next(row for row in app.timeline()["messages"] if row.get("reply_to") == sent)
        assert len(provider.requests) == 2
        tool_names = {tool["function"]["name"] for tool in provider.requests[1]["body"]["tools"]}
        assert tool_names == {"repair_native_diagram"}
        assert original_text in answer["body"]
        assert "一段非 JSON 的任意文字" not in answer["body"]
        if repair_format in {"tool", "text"}:
            part, = answer["detail"]["components"]
            assert part["layout"] == _FLOW["layout"]
        else:
            assert not answer["detail"].get("components")


def test_text_typography_keeps_semantics_and_rejects_free_style_fields():
    part = {"type": "panel", "title": "经营摘要", "state": [], "computed": [], "layout": {
        "type": "vstack", "children": [
            {"type": "text", "role": "headline", "text": "营收回升"},
            {"type": "text", "role": "key_number", "tone": "positive", "text": "+21%"},
            {"type": "text", "role": "caption", "text": "环比"},
            {"type": "text", "role": "source", "tone": "muted", "text": "四季度报告"},
            {"type": "text", "tone": "strong", "text": "旧格式"},
            {"type": "text", "role": "h1", "text": "无效角色"},
            {"type": "text", "role": "body", "tone": "rainbow", "text": "无效语义色"},
            {"type": "text", "role": "body", "text": "任意样式", "style": {"fontSize": 99}},
        ],
    }}
    compiled = compile(part)
    assert compiled["layout"]["children"] == part["layout"]["children"][:5] + [
        {"type": "text", "text": "无效角色"},
        {"type": "text", "role": "body", "text": "无效语义色"},
    ]


def test_composition_hints_cannot_drop_valid_nodes_or_supply_css():
    raw = {"type": "panel", "title": "组合", "layout": {
        "type": "row", "share": 8, "children": [
            {"type": "group", "title": "简述", "surface": "open",
             "children": [{"type": "text", "text": "有意义的内容。"}]},
            {"type": "text", "text": "其他内容。"},
        ],
    }}
    valid = normalized_component(raw)
    assert valid["layout"]["share"] == 8
    assert valid["layout"]["children"][0]["surface"] == "open"
    raw["layout"]["share"] = "8; color:red"
    raw["layout"]["children"][0]["surface"] = "url(unsafe)"
    projected = normalized_component(raw)["layout"]
    assert "share" not in projected and "surface" not in projected["children"][0]
    assert len(projected["children"]) == 2
    raw["layout"]["share"] = 6
    raw["layout"]["children"].append({"type": "text", "text": "第三段。"})
    projected = normalized_component(raw)["layout"]
    assert "share" not in projected and len(projected["children"]) == 3


def test_explicit_slider_routes_to_native_without_internal_names():
    from yunyi_core.agent.prompt import wants_native_panel

    assert wants_native_panel("比较两种年化的复利，用滑块调整年限。")
    assert wants_native_panel("解释后半段的增速，滑块可以调整年限。")
    assert not wants_native_panel("介绍一下滑块，有什么用？")
    assert not wants_native_panel("只要文字，不用滑块。")
    assert not wants_native_panel("做成独立网页，用滑块调整年限。")


def test_only_explicit_focused_chart_additions_can_continue_a_series():
    from yunyi_core.agent.prompt import continues_panel_series

    assert continues_panel_series("再加一条12%")
    assert continues_panel_series("在当前图里加入一条12%的曲线")
    assert not continues_panel_series("不要添加第三条曲线，只继续解释。")
    assert not continues_panel_series("年化收益率和曲线之间的关系是什么？")
    assert not continues_panel_series("在网页上加一条新曲线")
    assert not continues_panel_series("加仓 5% 是什么意思？")


def test_text_style_axes_are_independent_and_bad_hints_keep_panel_text():
    part = compile({"type": "panel", "title": "文字", "layout": {"type": "vstack", "children": [
        {"type": "text", "text": "+128.60万元", "role": "metric", "tone": "positive", "size": "2xl", "emphasis": "strong"},
        {"type": "text", "text": "辅助判断", "role": "subtitle", "tone": "bad", "size": "sm", "emphasis": []},
        {"type": "text", "text": "要保留的文字" * 25, "role": "title", "size": "2xl", "emphasis": "strong"},
        {"type": "text", "text": "旧记录", "role": "headline", "tone": "strong"},
    ]}})
    assert part is not None
    a, b, c, d = part["layout"]["children"]
    assert (a["role"], a["tone"], a["size"], a["emphasis"]) == ("metric", "positive", "2xl", "strong")
    assert b == {"type": "text", "text": "辅助判断", "role": "subtitle", "size": "sm"}
    assert c == {"type": "text", "text": "要保留的文字" * 25}
    assert (d["role"], d["tone"]) == ("headline", "strong")


def test_recursive_icon_and_image_schema_and_invalid_references():
    from yunyi_core.media_nodes import image_keys, ICON_NAMES
    ref = "resource:12345678-1234-1234-1234-123456789abc/2"
    part = compile({"type":"panel","title":"样例","layout":{"type":"row","children":[
        {"type":"image","resource":ref,"alt":"样例图","aspect":"landscape","size":"lg","fit":"contain"},
        {"type":"group","title":"解释","children":[
            {"type":"icon","name":"chip","size":"xl","tone":"accent","label":"芯片"},
            {"type":"text","role":"subtitle","text":"配置说明"},
            {"type":"image","resource":"https://example.com/invalid.png","alt":"禁止直接访问"},
            {"type":"icon","name":"arbitrary-svg"}
        ]}
    ]}})
    assert part and len(part["layout"]["children"][1]["children"]) == 2
    assert image_keys([part]) == {("12345678-1234-1234-1234-123456789abc",2)}
    assert "chip" in ICON_NAMES


def test_html_escape_is_bounded_resource_leaf():
    from yunyi_core.media_nodes import html_keys, referenced_html
    ref = "resource:12345678-1234-1234-1234-123456789abc/2"
    part = compile({"type":"panel","title":"演示组","layout":{"type":"row","children":[
        {"type":"html","resource":ref,"title":"三维","mode":"3d","aspect":"landscape","size":"lg"},
        {"type":"text","text":"独立说明"},
        {"type":"html","resource":"https://example.com/a","title":"禁止URL"},
        {"type":"html","resource":ref,"title":"不接受内联代码","html":"<script>test()</script>"},
    ]}})
    assert part and len(part["layout"]["children"]) == 2
    assert html_keys([part]) == {("12345678-1234-1234-1234-123456789abc",2)}
    assert referenced_html([part],[{"id":"12345678-1234-1234-1234-123456789abc","version":2,"kind":"web"}])
    assert not referenced_html([part],[{"id":"12345678-1234-1234-1234-123456789abc","version":2,"kind":"image"}])


def test_html_design_classes_are_not_custom_tags():
    from yunyi_core.media_nodes import invalid_html_design_tag
    assert invalid_html_design_tag('<yy-card><yy-button>错误</yy-button></yy-card>') == "yy-card"
    assert invalid_html_design_tag('<button class="yy-primary">正确</button>') is None
    assert invalid_html_design_tag('<script>const example = "<yy-card>";</script><!-- <yy-button> -->') is None
