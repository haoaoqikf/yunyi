import json
from pathlib import Path

from jsonschema import Draft7Validator

from yunyi_core.answer_page import compile_answer_page, join_page_declaration
from yunyi_core.visual_reply import project_visual

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "packages/protocol/schemas/v1.json").read_text("utf8"))


def headings(count=7):
    return "首句保存原样。🌤️\n\n" + "\n\n".join(f"## 议题 {i}\n\n内容 {i}。" for i in range(1, count + 1))


def semantic_flow(after, title="时间线"):
    return {"title": title, "after": after, "layout": {
        "type": "diagram", "kind": "flow", "flowLanes": 1,
        "nodes": [{"id": f"s{i}"} for i in range(8)],
        "edges": [{"from": f"s{i}", "to": f"s{i + 1}"} for i in range(7)],
    }}


def compile_wire(body, parts, regions, **kwargs):
    raw, position = join_page_declaration({"regions": regions}, body, parts)
    return compile_answer_page("分析离线材料", raw, position, **kwargs)


def test_default_fallback_retains_seven_ordered_topics_and_first_companion():
    body = headings()
    parts = [semantic_flow(body.index("##"))]
    output, verified, page = compile_answer_page("介绍历史，不用联网", body, parts)
    assert output is body and verified is parts
    assert (page["source"], page["reason"]) == ("fallback", "missing")
    assert [(x["kind"], x["items"]) for x in page["regions"]] == [
        ("flow", ["t0"]), ("main", ["v:时间线", "t1"]), ("cards", ["t2", "t3", "t4", "t5", "t6", "t7"]),
    ]
    for i in range(1, 8):
        ref = page["blocks"][f"t{i}"]
        assert output[ref["start"]:ref["end"]].strip() == f"## 议题 {i}\n\n内容 {i}。"


def test_same_content_supports_model_flow_card_or_main_page():
    data = headings(3)
    component = semantic_flow(data.index("##"))
    for mode, items, rest in [("flow", ["v:时间线"], ["t1", "t2", "t3"]),
                              ("main", ["v:时间线", "t1"], ["t2", "t3"]),
                              ("group", ["v:时间线", "t1", "t2"], ["t3"])]:
        fields = [{"kind": "flow", "items": ["t0"]}, {"kind": mode, "items": items},
                  {"kind": "cards", "items": rest}]
        if mode == "main":
            fields[1].update(share=5, tall=True)
        out, parts, page = compile_wire(data, [component], fields)
        assert out == data and parts == [component]
        assert (page["source"], page["reason"]) == ("model", "none")
        assert page["regions"][1]["kind"] == mode
        Draft7Validator({"definitions": SCHEMA["definitions"], "$ref": "#/definitions/answerPage"}).validate(page)


def test_name_repetition_and_declared_invalid_geometry_only_drop_its_region():
    data = headings()
    parts = [semantic_flow(data.index("##"), "同名"), semantic_flow(len(data), "同名"),
             semantic_flow(len(data), "同名#2")]
    out, verified, page = compile_wire(data, parts, [
        {"kind": "flow", "items": ["t0"]},
        {"kind": "main", "items": ["v:同名", "t1"], "share": 7},
        {"kind": "main", "items": ["v:同名#2", "t2"], "share": 99},
        {"kind": "cards", "items": ["t3", "t3"]},
        {"kind": "cards", "items": ["t4", "t99"]},
        {"kind": "cards", "items": [f"t{j}" for j in range(50)]},
    ])
    assert data in out and [p["layout"] for p in verified] == [p["layout"] for p in parts]
    assert (page["source"], page["reason"]) == ("mixed", "invalid")
    assert page["regions"][1]["source"] == "model"
    assert page["blocks"]["v:同名"] == {"index": 0}
    assert page["blocks"]["v:同名#2"] == {"index": 1}
    assert page["blocks"]["v:同名##2"] == {"index": 2}
    order = [ref for group in page["regions"] for ref in group["items"]]
    assert len(order) == len(set(order)) == len(page["blocks"])
    assert [ref for ref in order if ref.startswith("t")] == [f"t{i}" for i in range(8)]


def test_simple_plain_code_and_cross_chapter_links_remain_readable():
    for question, prose in [
        ("翻译一句话", "早上好。"), ("只给纯文本", headings()), ("保留原格式", headings()),
        ("解释 Markdown 示例", "```html\n<!-- yunyi-page: {} -->\n## 标题\n```"),
        ("分析两个角度", "## 甲\n\n见[证据][src]。\n\n## 乙\n\n[src]: https://example.com/source"),
        ("推导", "## 先看前提\n\n推导过程。\n\n## 接着推演\n\n由上式。"),
    ]:
        assert compile_answer_page(question, prose, []) == (prose, [], None)
    _, _, page = compile_answer_page("介绍七个主题，不要画图", headings(), [])
    assert page["regions"][1]["items"] == [f"t{i}" for i in range(1, 8)]


def test_stream_assignment_before_content_and_no_unfinished_slot_after_interrupt():
    data = headings(2)
    regions = [{"kind": "flow", "items": ["t0"]}, {"kind": "main", "items": ["v:时间线", "t1", "t2"], "tall": True}]
    opening = data[:data.index("##")]
    _, _, early = compile_wire(opening, [], regions, pending=True)
    assert early["regions"][1]["items"] == ["v:时间线", "t1", "t2"]
    assert set(early["blocks"]) == {"t0"}
    _, _, observed = compile_wire(data, [semantic_flow(data.index("##"))], regions, pending=True)
    assert observed["blocks"]["t0"] == early["blocks"]["t0"]
    assert observed["blocks"]["t1"]["ready"] and not observed["blocks"]["t2"]["ready"]
    _, _, resumed = compile_wire(data, [semantic_flow(data.index("##"))], regions)
    assert resumed["blocks"]["v:时间线"] == observed["blocks"]["v:时间线"]
    assert resumed["regions"] == observed["regions"]
    _, _, unfinished = compile_wire(opening, [], regions, pending=False)
    assert unfinished["regions"] == [{"kind":"flow", "items":["t0"], "source":"model"}]
    partial = "首段。\n\n<!-- yunyi-pa"
    out, _, page = compile_answer_page("离线问题", partial, [], pending=True)
    assert out.strip() == "首段。" and page is None


def test_typed_flow_connected_to_page_and_retains_existing_explanation():
    title = "原因链"
    args = {"body":"结论。", "title": title, "lanes": 1,
            "nodes": [{"id":"a","rank":0,"lane":0,"shape":"process","label":"开始"},
                      {"id":"b","rank":1,"lane":0,"shape":"process","label":"交付"}],
            "edges":[{"source":"a","target":"b"}],
            "explanation":{"takeaway":"同图解读"},
            "tail":"## 区分两种情况\n\n详细说明。\n\n## 找到例外\n\n同页分析。",
            "answer_page":{"regions":[{"kind":"flow","items":["t0"]},
                                      {"kind":"main","items":["v:原因链","t1","t2"],"tall":True}]}}
    raw, cards = project_visual("flow", args, complete=True)
    body, parts, page = compile_answer_page("画一张流程图并解释", raw, cards)
    assert page["source"] == "model" and page["regions"][1]["tall"]
    assert "<!-- yunyi-figures:" in body and "同图解读" in body
    assert parts[0]["layout"]["edges"] == [{"from":"a","to":"b"}]


def test_short_intro_is_implicit_only_if_model_covers_substantive_topics():
    text = headings(4)
    _, _, page = compile_wire(text, [], [{"kind":"cards","items":["t1","t2","t3","t4"]}])
    assert page["source"] == "model"
    assert page["regions"][0]["items"] == ["t0"]
    _, _, page = compile_wire(text, [], [{"kind":"cards","items":["t1","t2"]}])
    assert page["source"] == "mixed"


def test_typed_text_uses_one_structured_answer_for_independent_topics():
    from yunyi_core.answer_page import independent_topic_request
    assert independent_topic_request("分别分析四个独立的实验，不联网，给出各自风险。")
    assert not independent_topic_request("分别分析四个实验，保留原文格式。")
    assert not independent_topic_request("分别分析四个实验并写入文件。")
    args = {"body":"继续观察。","answer_page":{"regions":[{"kind":"cards","items":["t1","t2"]}]},
            "sections":[{"heading":"适合复用","text":"先验证。"},{"heading":"避免误读","text":"保留来源。"}]}
    raw, parts = project_visual("answer_text", args, complete=True)
    body, parts, page = compile_answer_page("分析四个主题", raw, parts)
    assert page["source"] == "model" and parts == []
    assert body == "继续观察。\n\n## 适合复用\n\n先验证。\n\n## 避免误读\n\n保留来源。"


def test_explicit_plain_words_override_composition():
    body = headings()
    for request in ("只给纯文字", "只要纯文本", "保持原样"):
        raw, parts = join_page_declaration({"regions": [{"kind": "cards", "items": ["t1", "t2"]}]}, body, [])
        assert compile_answer_page(request, raw, parts) == (body, [], None)


def test_internal_layout_comment_does_not_make_short_unplanned_opening_substantive():
    body = "<!-- yunyi-figures: " + "x" * 500 + " -->\n" + headings(3)
    out, _, page = compile_wire(body, [], [{"kind": "cards", "items": ["t1", "t2", "t3"]}])
    assert out == body
    assert (page["source"], page["reason"]) == ("model", "none")


def test_document_chapters_bind_evidence_before_delivery_order_at_any_count():
    for count in (1, 2, 3, 5):
        body = "<!-- yunyi-report -->\n\n摘要。"
        parts = []
        for i in range(count):
            titles = [f"样本{i}"] + (["附图"] if i == 1 else [])
            marker = json.dumps({"layout": "wide", "figures": titles}, ensure_ascii=False)
            body += f"\n\n## 观测{i}\n\n<!-- yunyi-figures: {marker} -->"
            parts.extend({"type": "panel", "title": t, "layout": {"type": "chart"}} for t in titles)
        parts.reverse()
        for part in parts:
            part["after"] = len(body)
        for pending in (True, False):
            out, components, page = compile_answer_page("比较样本", body, parts, pending=pending)
            assert out == body and components == parts
            assert page["document"] and page["source"] == "fallback"
            assert page["regions"][0]["items"] == ["t0"]
            assert page["regions"][1]["items"] == ["t1", "v:样本0"]
            if not pending:
                assert all(region["kind"] == "chapter" for region in page["regions"][1:])
            if count > 1:
                assert page["regions"][2]["items"] == ["t2", "v:样本1", "v:附图"]
            Draft7Validator({"definitions": SCHEMA["definitions"], "$ref": "#/definitions/answerPage"}).validate(page)


def test_document_preserves_each_unclaimed_visual_and_rejects_broken_plan():
    data = "摘要。\n\n## 标题\n\n<!-- yunyi-figures: [\"缺项\"] -->"
    cards = [semantic_flow(len(data), "重复") for _ in range(2)]
    _, _, page = compile_wire(data, cards, [{"kind": "cards", "items": ["v99"]}])
    assert page["document"] and page["reason"] == "invalid"
    assert [item for r in page["regions"] for item in r["items"]] == ["t0", "t1", "v:重复", "v:重复#2"]


def test_section_cards_keep_implicit_figures_with_their_headings():
    body = '## 供给\n\n<!-- yunyi-figures: ["样本"] -->\n\n## 需求\n\n文字说明。'
    part = {"type": "panel", "title": "样本", "layout": {"type": "chart"}}
    _, _, page = compile_wire(body, [part], [{"kind": "cards", "items": ["t1", "t2"]}])
    assert page["document"] and page["source"] == "model"
    assert [r["items"] for r in page["regions"]] == [["t1", "v:样本"], ["t2"]]


def test_mid_chapter_offsets_do_not_pair_a_visual_with_the_following_topic():
    body = headings(2)
    chart = semantic_flow(body.index("## 议题 2"))
    _, _, page = compile_answer_page("分析材料", body, [chart])
    assert page["document"]
    assert page["regions"][1]["items"] == ["t1", "v:时间线"]
    assert page["regions"][2]["items"] == ["t2"]


def test_presentation_is_bounded_and_cannot_break_geometry_or_manufacture_text():
    body = headings(2)
    parts = [semantic_flow(body.index("##"))]
    plan = {
        "regions": [{"kind": "flow", "items": ["t0"]},
                    {"kind": "group", "items": ["v1", "t1", "t2"]}],
        "presentation": {
            "t0": {"role": "headline", "tone": "accent"},
            "t1": {"role": "headline", "tone": "adverse", "surface": "card", "css": "color:red"},
            "t2": {"tone": ["positive"], "surface": "purple"},
            "t99": {"role": "headline"}, "v1": {"surface": "card"},
        },
    }
    wire, parts_with_marker = join_page_declaration(plan, body, parts)
    for pending in (False, True):
        out, projected, page = compile_answer_page("分析", wire, parts_with_marker, pending=pending)
        assert out == body and projected == parts and page["source"] == "model"
        assert page["presentation"] == {
            "t0": {"role": "headline", "tone": "accent"}, "t1": {"tone": "adverse", "surface": "card"}
        }
        Draft7Validator({"definitions": SCHEMA["definitions"], "$ref": "#/definitions/answerPage"}).validate(page)
    assert compile_answer_page("只给纯文字", wire, parts_with_marker)[2] is None


def test_anchored_report_keeps_model_surface_while_preserving_figure_anchor():
    body = '<!-- yunyi-report -->\n\n订单增加，利润承压。\n\n## 订单\n\n<!-- yunyi-figures: ["样本"] -->\n\n## 方法\n\n口径须一致。'
    parts = [{"type": "panel", "title": "样本", "layout": {"type": "chart"}, "after": len(body)}]
    plan = {"regions": [{"kind": "flow", "items": ["t0"]}, {"kind": "cards", "items": ["t1", "t2"]}],
            "presentation": {"t1": {"tone": "positive", "surface": "card"}, "t2": {"surface": "open"}}}
    out, projected = join_page_declaration(plan, body, parts)
    out, projected, page = compile_answer_page("分析", out, projected)
    assert out == body and projected == parts and page["document"]
    assert page["regions"][1]["items"] == ["t1", "v:样本"]
    assert page["presentation"] == {"t0": {"role": "headline"}, **plan["presentation"]}


def test_short_direct_answer_does_not_create_a_visual_page():
    _, _, page = compile_answer_page("9乘7是多少", "63。", [])
    assert page is None


def test_typography_axes_keep_original_copy_and_never_resize_long_chapters():
    original = "+128.60万元\n\n## 结论\n\n" + "保留完整的长期说明。" * 18
    plan = {
        "regions": [{"kind": "flow", "items": ["t0"]}, {"kind": "cards", "items": ["t1"]}],
        "presentation": {
            "t0": {"role": "metric", "tone": "positive", "size": "2xl", "emphasis": "strong"},
            "t1": {"role": "body", "tone": "negative", "size": "lg", "emphasis": "strong", "surface": "card"},
        },
    }
    body, parts = join_page_declaration(plan, original, [])
    out, _, page = compile_answer_page("呈现经营对照", body, parts)
    assert out == original
    assert page["presentation"] == {"t0": plan["presentation"]["t0"], "t1": {"role": "body", "tone": "negative", "surface": "card"}}
    Draft7Validator({"definitions": SCHEMA["definitions"], "$ref": "#/definitions/answerPage"}).validate(page)


def test_title_style_targets_heading_without_rewriting_markdown():
    original = "说明。\n\n## 同一级的章节标题\n\n" + "正文保留。" * 30
    choice = {"role": "subtitle", "size": "lg", "emphasis": "medium"}
    plan = {"regions": [{"kind": "flow", "items": ["t0"]},
                        {"kind": "cards", "items": ["t1"]}], "presentation": {"t1": choice}}
    body, parts = join_page_declaration(plan, original, [])
    out, _, page = compile_answer_page("说明各主题", body, parts)
    assert out == original and page["presentation"] == {"t1": choice}


def test_visual_layout_covers_compact_native_tables_media_and_real_heading():
    body = "结论。\n\n## 解读\n\n已知数据支持这一判断。"
    for layout in [
        {"type": "table", "columns": ["指标", "甲", "乙", "丙", "丁"], "rows": [["营收", "1", "2", "3", "4"]]},
        {"type": "image", "resource": "resource:11111111-1111-4111-8111-111111111111/1", "alt": "示意"},
        {"type": "timeline", "items": []},
    ]:
        parts = [{"type": "panel", "title": "证据", "after": body.index("##"), "layout": layout}]
        out, verified, page = compile_answer_page("解释给定信息", body, parts)
        assert out == body and verified == parts
        assert page["regions"][1]["kind"] == "main"
        assert page["regions"][1]["items"] == ["v:证据", "t1"]
