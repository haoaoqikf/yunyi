"""回答组件登记表：协议镜像与模型提示都从同一份登记派生。"""

import json
from pathlib import Path

from yunyi_core.components import (
    MAX_COMPONENTS, component_definition, components_definition, normalized_component,
    panel_node_definition,
)
from yunyi_core.panels import example_panel
from yunyi_core.replies import _FLOW, _SIMPLE

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "protocol/schemas/v1.json").read_text(encoding="utf-8")
)


def test_protocol_mirror_matches_registry():
    # 镜像由 scripts/sync-protocol-schema.py 生成；跑一次就能修好这里的差异。
    assert SCHEMA["definitions"]["component"] == component_definition()
    assert SCHEMA["definitions"]["components"] == components_definition()
    assert SCHEMA["definitions"]["panelNode"] == panel_node_definition()
    assert components_definition()["maxItems"] == MAX_COMPONENTS
    # 图块计划最多列出同一条回复可登记的全部图块。
    assert SCHEMA["definitions"]["visualPlan"]["maxItems"] == MAX_COMPONENTS


def test_model_examples_match_the_runtime_contract():
    for example in (_SIMPLE, _FLOW, example_panel()):
        assert normalized_component(example) is not None
    for kind in ("steps", "comparison", "curve", "bar", "linear_motion"):
        assert normalized_component({"type": kind, "title": "旧组件"}) is None


def test_chart_appearance_keeps_checked_properties_without_losing_values():
    chart = {**_SIMPLE["layout"], "appearance": {
        "palette": "cool", "colorBy": "category", "colors": {"一": "#190abc", "二": "url(file:x)", "三": "blue"},
        "highlight": "二", "labels": "focus", "legend": False, "grid": True, "density": "compact",
        "fill": "satin", "ringSize": "large", "center": 0, "__proto__": {"color": "invalid"},
    }}
    result = normalized_component({**_SIMPLE, "layout": chart})
    assert result["layout"]["appearance"] == {
        "palette": "cool", "colorBy": "category", "colors": {"一": "#190ABC"},
        "highlight": "二", "labels": "focus", "legend": False, "grid": True, "density": "compact", "fill": "satin",
    }
    assert result["layout"]["series"] == _SIMPLE["layout"]["series"]
    assert normalized_component({**_SIMPLE, "layout": {**chart, "appearance": "x" * 1_000_000}}) == normalized_component(_SIMPLE)
    # Even valid outfit must not suppress a chart when only the original data fits.
    max_chars = len(json.dumps(normalized_component(_SIMPLE), ensure_ascii=False))
    assert normalized_component({**_SIMPLE, "layout": chart}, max_chars=max_chars) == normalized_component(_SIMPLE)

def test_markdown_media_resolution_is_scoped_and_ignores_code():
    from yunyi_core.media_nodes import markdown_media_keys, referenced_markdown_media
    rid = "11111111-1111-4111-8111-111111111111"
    other = "22222222-2222-4222-8222-222222222222"
    ref = {"id":rid,"version":1,"kind":"image"}
    direct = f"![image](resource:{rid}/1)"
    reference = f"![image][Fixture]\n\n[fixture]: resource:{rid}/1"
    assert markdown_media_keys(direct) == markdown_media_keys(reference) == {(rid,1)}
    assert referenced_markdown_media(reference,[ref]) == [ref]
    assert referenced_markdown_media(reference,[]) == []
    assert referenced_markdown_media(reference,[{"id":other,"version":1,"kind":"image"}]) == []
    assert referenced_markdown_media(reference,[{**ref,"kind":"web"}]) == []
    assert markdown_media_keys(f"```md\n{direct}\n```") == set()
    assert markdown_media_keys(f"[unused]: resource:{rid}/1") == set()
    assert markdown_media_keys(f"`{direct}`") == set()
