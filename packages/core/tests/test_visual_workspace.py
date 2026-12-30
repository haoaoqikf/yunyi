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


def test_auto_plan_uses_independent_charts_not_tables_or_duplicate_renderings():
    from yunyi_core.visual_workspace import automatic_chart_plan

    first = chart("营收", [3, 4])
    clone = chart("同一营收折线", [3, 4])
    clone["layout"]["kind"] = "line"
    second = chart("净利润", [1, 2])
    third = chart("现金流", [2, 3])
    table = {"type": "panel", "title": "明细", "layout": {"type": "table"}}
    assert not automatic_chart_plan([first, clone, table, second])
    assert automatic_chart_plan([first, clone, table, second, third]) == ["营收", "净利润", "现金流"]
    group = {"type": "panel", "title": "同一编排", "layout": {
        "type": "vstack", "children": [first["layout"], second["layout"], third["layout"]]}}
    assert automatic_chart_plan([group]) == ["同一编排"]
    group["state"] = [{"key": "interactive"}]
    assert not automatic_chart_plan([group])


def test_semantic_comparison_promotes_in_same_turn_without_layout_call(tmp_path, vault):
    axes = {"axis": "年份", "categories": ["2023", "2024"]}
    figures = [{"title": title, "kind": "bar", "unit": "亿元",
                "series": [{"label": "虚构公司", "values": values}]}
               for title, values in [("营收", [100, 124]), ("利润", [12, 16]), ("现金流", [15, 19])]]
    steps = [{"kind": "tool", "name": "deliver_visual", "args": {
        "title": "经营质量", "comparison": {**axes, "charts": figures},
    }}, {"kind": "text", "text": "营收、净利润和现金流同步改善。"}]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        frames = []
        app.chat.emit = lambda name, item: frames.append(item) if name == "chat.stream" else None
        app.discovery.changed = lambda: None
        app.send("用提供的虚构样本分析增长、盈利、现金流。2023/2024 年营收 100/124、利润 12/16、现金流 15/19 亿元。不联网。")
        reply = app.timeline()["messages"][-1]
        assert reply["detail"]["visual_plan"] == ["营收", "利润", "现金流"]
        assert len(reply["detail"]["components"]) == 3 and "同步改善" in reply["body"]
        assert any(frame.get("visual_plan") == ["营收", "利润", "现金流"] and len(frame["components"]) == 3
                   for frame in frames)
        inputs = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(inputs) == 2  # one answer tool call plus its response; no classifier or layout call
        assert "独立" in inputs[0]["messages"][0]["content"] and "deliver_visual" in inputs[0]["messages"][0]["content"]


def test_plain_answer_needs_one_model_request_and_never_a_plan(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "环比是与上一个周期相比。"}]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("环比是什么意思？只用文字，不联网。")
        detail = app.timeline()["messages"][-1]["detail"]
        assert not detail.get("visual_plan") and not detail.get("components")
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 1


def test_default_two_chart_skeleton_is_not_automatic(tmp_path, vault):
    plan = {"kind": "tool", "name": "plan_visual_workspace", "args": {"titles": ["营收", "净利润"]}}
    with harness(tmp_path, vault, steps=[plan, {"kind": "text", "text": "营收与净利润都在增长。"}]) as (app, _):
        app.discovery.changed = lambda: None
        app.send("分析一下这个样本的营收和净利润，不联网。")
        detail = app.timeline()["messages"][-1]["detail"]
        assert not detail.get("visual_plan")


def test_semantic_group_may_finish_in_one_response_without_chart_keywords(tmp_path, vault):
    values = [("产量", "件", [20, 22]), ("耗水", "升", [30, 29]), ("瑕疵率", "%", [9, 6])]
    group = {"kind": "tool", "name": "deliver_chart_group", "args": {
        "summary": "产量增加，耗水和瑕疵率下降。",
        "axes": [{"key": "period", "label": "周", "categories": ["A", "B"]}],
        "charts": [{"title": title, "kind": "bar", "unit": unit, "axis": "period",
                    "series": [{"label": title, "values": data}]} for title, unit, data in values],
    }}
    with harness(tmp_path, vault, steps=[group]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("分析 A、B 周产量（20/22 件）、耗水（30/29 升）和瑕疵率（9/6%），使用给出的数，不联网。")
        reply = app.timeline()["messages"][-1]
        assert reply["detail"]["visual_plan"] == [title for title, _, _ in values]
        assert "产量增加" in reply["body"]
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 1


def test_chart_group_draft_exposes_only_complete_safe_summary():
    from yunyi_core.visual_reply import VisualDraft

    draft = VisualDraft("chart_group")
    draft.feed('{"summary":"营收增长')
    assert not draft.chart_summary()
    draft.feed('。","axes":[{"key":"quarter"')
    assert draft.chart_summary() == "营收增长。"
    draft = VisualDraft("chart_group")
    draft.feed('{"summary":"```json 内部协议"}')
    assert not draft.chart_summary()


def test_source_data_fallback_renders_exact_original_values_without_second_model_call(tmp_path, vault):
    question = "总结虚构温室试验的三个观测维度，方便快速对照。A、B、C 三周：产量 20、25、29 公斤；耗水 110、94、89 升；坏果率 12、8、4%。只使用提供的数据。"
    reply_text = "产量持续增加，耗水持续下降，同时坏果率降低。三组变化同时出现，说明这组样本的资源效率有所提高。"
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": reply_text}]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(question)
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == reply_text
        assert reply["detail"]["visual_plan"] == ["产量", "耗水", "坏果率"]
        charts = [part["layout"] for part in reply["detail"]["components"]]
        assert [node["series"][0]["values"] for node in charts] == [[20,25,29],[110,94,89],[12,8,4]]
        assert all(node["categories"] == ["A","B","C"] for node in charts)
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 1


def test_source_data_fallback_rejects_incomplete_or_ambiguous_data():
    from yunyi_core.visual_workspace import factual_chart_fallback

    body = "三项原始数值分别对应营收、净利润和经营现金流。我们需要按这三个维度分别理解经营情况。"
    full = "分析经营情况。2023/2024/2025 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。"
    cards = factual_chart_fallback(full, body)
    assert len(cards) == 3 and cards[2]["layout"]["series"][0]["values"] == [15,19,26]
    assert not factual_chart_fallback(full.replace("15/19/26", "15/19"), body)
    assert not factual_chart_fallback(full.replace("亿元，净利润", "，净利润"), body)
    assert not factual_chart_fallback(full.replace("2023/2024/2025", "2023/2023/2025"), body)
    assert not factual_chart_fallback(full, "仅讨论营收，十分有限的一条观察，完全不讨论其他主题或测量。")
    assert not factual_chart_fallback(full + "https://example.com/", body)


def test_source_group_completes_partial_model_charts_without_replacing_them():
    from copy import deepcopy
    from yunyi_core.visual_workspace import complete_factual_chart_group, factual_chart_fallback

    question = "分析经营情况。2023/2024/2025 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。"
    answer = "三项原始数值分别对应营收、净利润和经营现金流。我们需要按这三个维度分别理解经营情况。"
    cards = factual_chart_fallback(question, answer)
    assert complete_factual_chart_group(question, answer, cards[:1]) == cards[1:]
    assert complete_factual_chart_group(question, answer, cards) == []
    assert complete_factual_chart_group("只画一张图。" + question, answer, cards[:1]) == []
    combo = deepcopy(cards[0])
    combo.update(title="原值总览")
    combo["layout"]["series"].append(cards[1]["layout"]["series"][0])
    assert complete_factual_chart_group(question, answer, [combo]) == cards
    conflict = deepcopy(cards[0])
    conflict["layout"]["series"][0]["values"] = [100, 124, 999]
    assert complete_factual_chart_group(question, answer, [conflict]) == []


def test_explicit_text_cards_use_checked_native_groups(tmp_path, vault):
    from yunyi_core.agent.visual_delivery import text_card_layout

    local = {"type":"group","title":"本地备份","children":[{"type":"text","text":"恢复快。"}]}
    remote = {"type":"group","title":"异地备份","children":[{"type":"text","text":"跨设备保存。"}]}
    row = {"type":"row","children":[local,remote]}
    assert text_card_layout(row)
    assert not text_card_layout({"type":"text","text":"普通解释"})
    assert not text_card_layout({**row,"children":[local,{**remote,"children":[{"type":"slider","bind":"a"}]}]})
    with harness(tmp_path, vault, steps=[
        {"kind":"tool","name":"deliver_visual","args":{"title":"两种方案","layout":row}},
        {"kind":"text","text":"按恢复要求选择。"},
    ]) as (app, _):
        app.discovery.changed = lambda: None
        app.send("用纯文字卡片比较两种方案，不要出图，不联网。")
        reply = app.timeline()["messages"][-1]
        assert reply["body"] == "按恢复要求选择。"
        assert reply["detail"]["components"][0]["layout"] == row
        assert not reply["detail"].get("visual_plan")


def test_chart_narrative_places_only_available_figures_once():
    from yunyi_core.agent.chart_group import ChartNarrativeSection, chart_narrative
    sections = [
        ChartNarrativeSection(heading="经营\n变化", explanation="营收和利润一起看。", figures=["营收", "利润", "营收"], layout="compare"),
        ChartNarrativeSection(heading="风险", explanation="只用已有数据。", figures=["营收", "未校验", "承诺"]),
    ]
    body = chart_narrative("先说结论。", sections, ["营收", "承诺", "利润"])
    assert body.index("先说结论") < body.index("## 经营 变化") < body.index('["营收", "利润"]')
    assert body.index("## 风险") < body.index('["承诺"]')
    assert "未校验" not in body
    assert '"layout": "compare"' in body
    assert '{"figures": ["承诺"]}' in body  # No styling directive: the UI may compose the section.


def test_report_card_narration_is_bounded_to_verified_figures():
    from yunyi_core.agent.chart_group import ChartNarrativeSection, chart_narrative
    sections = [
        ChartNarrativeSection(heading="营收", figures=["营收"], layout="lead",
                              takeaway="150 亿元", note="比较 Q3 --> Q4"),
        ChartNarrativeSection(heading="缺失", figures=["未交付"], layout="pair",
                              takeaway="尚未确认", note="在正文保留说明"),
    ]
    body = chart_narrative("示例数据", sections, ["营收"])
    assert '"layout": "lead"' in body
    assert '"takeaway": "150 亿元"' in body
    assert r"比较 Q3 --\u003e Q4" in body
    assert "在正文保留说明" in body and "未交付" not in body


def test_batch_report_keeps_markdown_and_placements_in_one_final_tool(tmp_path, vault):
    axes = [{"key": "q", "label": "季度", "categories": ["Q1", "Q2"]}]
    charts = [{"title": title, "kind": "bar", "axis": "q", "unit": "亿元", "series": [{"label": title, "values": values}]}
              for title, values in [("现金流", [4, 5]), ("营收", [10, 20]), ("利润", [2, 3])]]
    sections = [{"heading": "盈利", "explanation": "营收和利润增长。", "figures": ["营收", "利润"]},
                {"heading": "现金流", "explanation": "详细分析：增加一亿。", "figures": ["现金流"],
                 "context": "只对照所给季度。", "insights": {"现金流":"现金流增加。","利润":"这一句属于另一张图。"}}]
    event = {"kind": "tool", "name": "deliver_chart_group",
             "args": {"summary": "经营数据改善。", "axes": axes, "charts": charts, "sections": sections}}
    with harness(tmp_path, vault, steps=[event]) as (app, _):
        app.discovery.changed = lambda: None
        app.send("分析 A、B 季营收（10/20 亿元）、利润（2/3 亿元）和现金流（4/5 亿元），分章阅读，只用给定数据，不联网。")
        result = app.timeline()["messages"][-1]
        assert "经营数据改善" in result["body"], result
        assert result["body"].index("经营数据改善") < result["body"].index("## 盈利")
        assert result["body"].index('["营收", "利润"]') < result["body"].index("## 现金流")
        assert result["body"].endswith("详细分析：增加一亿。")
        assert '"insights": {"现金流": "现金流增加。"}' in result["body"]
        assert "这一句属于另一张图" not in result["body"]
        assert result["body"].index("只对照所给季度。") < result["body"].index("详细分析：增加一亿。")
        assert [card["title"] for card in result["detail"]["components"]] == ["现金流", "营收", "利润"]


def test_single_chart_can_anchor_to_current_section_without_extra_model_round(tmp_path, vault):
    marker = '<!-- yunyi-figures: {"figures":["营收"],"layout":"lead"} -->'
    steps = [
        {"kind": "tool", "name": "deliver_visual", "args": {
            "title": "营收", "layout": chart("营收", [5, 7])["layout"],
        }},
        {"kind": "text", "text": "## 营收变化\n\n这一期营收从 5 亿升到 7 亿。\n\n" + marker},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("分析虚构营收变化，2023 和 2024 年分别为 5 亿和 7 亿；把趋势图放在解释旁，不联网。")
        reply = app.timeline()["messages"][-1]
        assert reply["body"].startswith("<!-- yunyi-report -->\n\n## 营收变化")
        assert marker in reply["body"]
        assert [(p["title"], p["layout"]["series"][0]["values"])
                for p in reply["detail"]["components"]] == [("营收", [5, 7])]
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 2


def test_figure_placement_only_matches_current_verified_visual_outside_fences():
    from yunyi_core.agent.visual_delivery import has_figure_placement

    panels = [chart("营收", [5, 7]), chart("利润", [2, 3])]
    pair = '<!-- yunyi-figures: {"figures":["营收","利润"],"layout":"compare"} -->'
    assert has_figure_placement("## 对照\n\n" + pair, panels)
    assert not has_figure_placement(pair, [])
    assert not has_figure_placement(pair, [chart("旧图", [1, 2])])
    assert not has_figure_placement("````markdown\n```\n" + pair + "\n````", panels)
    assert not has_figure_placement("普通解读，不指定位置。", panels)


def test_semantic_narrative_preserves_order_but_flattens_incomplete_overview():
    from yunyi_core.agent.chart_group import ChartNarrativeSection, chart_narrative

    section = ChartNarrativeSection(heading="经营质量", relation="overview", figures=["核心", "辅一", "辅二"],
                                    explanation="图后分析。")
    start = chart_narrative("本轮结论。", [section], ["核心", "辅一", "辅二"])
    assert '"figures": ["核心", "辅一", "辅二"], "relation": "overview"' in start
    partial = chart_narrative("本轮结论。", [section], ["核心", "辅一"])
    assert '"figures": ["核心", "辅一"], "relation": "sequence"' in partial
    assert partial.endswith("图后分析。")


def test_canvas_narrative_retains_opening_detail_and_checked_references():
    from yunyi_core.agent.chart_group import ChartNarrativeSection, chart_narrative
    from yunyi_core.answer_page import figure_placements

    titles = ["营收", "净利润", "现金流"]
    sections = [ChartNarrativeSection(heading="证据", relation="canvas", figures=titles, explanation="详细分析与来源。")]
    cards = [{"type": "panel", "title": title, "layout": {"type": "chart"}} for title in titles]
    body = chart_narrative("一句判断。", sections, titles)
    assert list(figure_placements(body, cards)) == [{"figures": titles, "relation": "canvas"}]
    assert body.index("一句判断。") < body.index("yunyi-figures") < body.index("详细分析与来源。")
    incomplete = chart_narrative("一句判断。", sections, titles[:2])
    assert list(figure_placements(incomplete, cards)) == [{"figures": titles[:2], "relation": "sequence"}]


def test_editorial_summary_promotes_only_a_single_clear_sentence():
    from yunyi_core.agent.chart_group import ChartNarrativeSection, chart_narrative

    focus = ChartNarrativeSection(heading="利润证据", skeleton="focus", figures=["利润"],
                                  note="仍需成本数据。", explanation="## 深入分析\n\n后续核对费用。")
    report = chart_narrative("利润持续下滑。", [focus], ["利润"])
    assert "\n\n## 利润持续下滑。\n\n## 利润证据\n" in report
    assert report.count("仍需成本数据。") == report.count("后续核对费用。") == 1
    assert report.index("yunyi-figures:") < report.index("## 深入分析")
    for summary in ["营收上升。利润下降。", "> 引用原始话语"]:
        assert f"\n\n{summary}\n" in chart_narrative(summary, [focus], ["利润"])
    reading = focus.model_copy(update={"skeleton": "reading"})
    assert "\n\n利润持续下滑。\n" in chart_narrative("利润持续下滑。", [reading], ["利润"])
