from yunyi_core.cognitive_layout import prepend_units
from yunyi_core.visual_reply import VisualDraft, project_visual


def test_typed_flow_reserves_valid_explanation_while_nodes_are_still_arriving():
    fields = {"title": "方案的执行回路", "body": "总判断。",
              "explanation": {"takeaway": "历史记录可复用", "note": "减少重复执行成本。"}}
    draft = VisualDraft("flow")
    draft.feed(fields)
    prefix, _ = draft.snapshot()
    assert prefix.startswith("总判断。\n\n<!-- yunyi-figures:")
    fields.update(lanes=1, nodes=[{"id": "a", "label": "读取输入", "rank": 0, "lane": 0, "shape": "process"},
                                 {"id": "b", "label": "存储结果", "rank": 1, "lane": 0, "shape": "process"}],
                  edges=[{"source": "a", "target": "b"}], tail="详细分析放在下面。",
                  annotation={"node": "b", "text": "留着下次使用"})
    final, parts = project_visual("flow", fields, complete=True)
    assert final.index("<!-- yunyi-figures:") == prefix.index("<!-- yunyi-figures:")
    assert '"node":"b"' in final and "详细分析放在下面。" in final
    assert len(parts) == 1 and parts[0]["after"] == len("总判断。")
    unknown, _ = project_visual("flow", {**fields, "annotation": {"node": "typo", "text": "此节点不存在"}}, complete=True)
    assert "此节点不存在" not in unknown


def test_generic_unit_appears_in_the_same_early_region_and_preserves_scalar_offsets():
    part = {"title": "机制图", "after": len("短判断😀。")}
    data = {"机制图": {"takeaway": "观点", "note": "贴图说明"}}
    opening = "短判断😀。"
    preview, projected = prepend_units(opening, [part], data, opening)
    final, _ = prepend_units("后续详细分析。", [part], data, opening)
    assert preview.splitlines()[:3] == final.splitlines()[:3]
    assert final.endswith("后续详细分析。")
    assert projected[0]["after"] == len(preview)
    body, _ = prepend_units("没有关联", [{**part, "title": "其他图"}], data)
    assert body == "没有关联"
    body, _ = prepend_units("安全文字", [part], {"机制图": {"note": "-->\n![外部链接]"}})
    assert body == "安全文字"


def test_typed_and_tool_explanations_project_clear_bounded_points_and_keep_tail():
    from yunyi_core.cognitive_layout import FigureExplanation, explanation_fields, explained_marker

    entries = [{"title": " 替代 ", "text": "规则明确的任务先变。"},
               {"title": "增强", "text": "判断和协作仍需由人负责。"}]
    explanation = FigureExplanation(takeaway="岗位由任务构成", points=entries)
    fields = explanation_fields(explanation.model_dump())
    assert fields["points"][0]["title"] == "替代"
    assert explanation_fields({"points": entries + [{"title": "<无效>", "text": "不投影"}]})["points"] == fields["points"]
    assert not explanation_fields({"points": entries * 2})
    assert explained_marker("机制图", {"points": [{"title": "错误", "text": "-->"}]}) == ""

    draft = VisualDraft("flow")
    draft.feed({"title": "机制图", "body": "一句结论。", "explanation": explanation.model_dump()})
    prefix, _ = draft.snapshot()
    assert '"points":' in prefix and "替代" in prefix
    tail = "## 常见误读\n\n任务和职位是两个概念。\n\n## 如何应对\n\n审查实际工作内容。"
    body, parts = prepend_units(tail, [{"title": "机制图"}], {"机制图": fields})
    assert '"points":' in body and body.endswith(tail) and parts[0]["after"] == len(body)
