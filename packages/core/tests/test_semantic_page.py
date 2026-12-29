import json
from pathlib import Path

from jsonschema import Draft7Validator
from yunyi_core.answer_page import compile_answer_page, join_page_declaration
from yunyi_core.semantic_page import with_semantic_page

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "packages/protocol/schemas/v1.json").read_text("utf8"))
VALIDATE = Draft7Validator({"definitions": SCHEMA["definitions"], "$ref": "#/definitions/answerPage"}).validate


def sample():
    body = "结论。🌤️\n\n## 证据说明\n\n样本增长。\n\n## 详细分析\n\n口径保持一致。"
    component = {"type":"panel","title":"趋势","after":len(body),"layout":{"type":"chart","kind":"line"}}
    semantic = {"version":1,"units":[
        {"id":"lead","items":["t0"],"importance":"primary","role":"reading"},
        {"id":"plot","items":["v1","t1"],"importance":"primary"},
        {"id":"detail","items":["t2"],"importance":"secondary"}],
        "relations":[{"type":"evidence","source":"plot","target":"lead"},
                     {"type":"explanation","source":"detail","target":"plot"}],
        "readingOrder":["lead","plot","detail"]}
    return body, component, semantic


def test_model_semantics_normalize_aliases_and_persist_no_geometry():
    text,component,semantic=sample()
    wire,parts=join_page_declaration({"semantic":semantic},text,[component])
    body,parts,page=compile_answer_page("离线分析",wire,parts)
    assert body==text and parts==[component]
    graph=page["semantic"]
    assert graph["source"]=="model" and graph["readingOrder"]==semantic["readingOrder"]
    assert graph["units"][1]["items"]==["v:趋势","t1"]
    assert graph["relations"]==semantic["relations"]
    assert not {"share","span","columns","regions"} & set(graph)
    VALIDATE(page)


def test_bad_graph_falls_back_without_dropping_any_content():
    text,component,semantic=sample()
    semantic["units"][1]["items"].append("t2")  # duplicate
    wire,parts=join_page_declaration({"semantic":semantic},text,[component])
    body,parts,page=compile_answer_page("离线分析",wire,parts)
    assert body==text and parts==[component]
    assert page["semantic"]["source"]=="legacy"
    assert set(page["blocks"])=={r for u in page["semantic"]["units"] for r in u["items"]}
    VALIDATE(page)


def test_pending_graph_reserves_stable_unit_ids_and_does_not_leak_marker():
    text,component,semantic=sample()
    prefix=text.split("##")[0]
    wire,parts=join_page_declaration({"semantic":semantic},prefix,[])
    body,parts,page=compile_answer_page("离线分析",wire,parts,pending=True)
    assert body==prefix and page["semantic"]["source"]=="model"
    assert page["semantic"]["readingOrder"]==semantic["readingOrder"]
    assert page["semantic"]["units"][1]["items"]==["v1","t1"]
    VALIDATE(page)


def test_legacy_list_partitions_exact_body_and_binds_detached_heading():
    text="示例开场。\n\n## 多个类别\n\n"+"\n".join(f"- **类别{i}**："+"每种类别有独立的用途和诊断措施。"*5 for i in range(7))+"\n\n## 证据表\n\n## 后续分析\n\n使用原值。"
    starts=[text.index("## 多个类别"),text.index("## 证据表"),text.index("## 后续分析")]
    page={"source":"model","reason":"none","blocks":{"t0":{"start":0,"end":starts[0],"ready":True},
        "t1":{"start":starts[0],"end":starts[1],"ready":True},"t2":{"start":starts[1],"end":starts[2],"ready":True},
        "t3":{"start":starts[2],"end":len(text),"ready":True},"v:表":{"index":0}},
        "regions":[{"kind":"flow","source":"model","items":["t0"]},{"kind":"cards","source":"model","items":["t1","t2"]},
                   {"kind":"flow","source":"model","items":["v:表"]},{"kind":"cards","source":"model","items":["t3"]}]}
    new=with_semantic_page(page,text)
    graph=new["semantic"]
    assert "semantic" not in page
    assert len(graph["fragments"])==8
    assert "".join(text[r["start"]:r["end"]] for r in graph["fragments"].values())==text[starts[0]:starts[1]]
    assert next(u for u in graph["units"] if u["id"]=="v:表")["items"]==["t2","v:表"]
    assert new["regions"]==page["regions"]
    VALIDATE(new)


def test_plain_text_format_remains_outside_graph():
    text,component,semantic=sample()
    wire,parts=join_page_declaration({"semantic":semantic},text,[component])
    assert compile_answer_page("只给纯文本",wire,parts)[2] is None
