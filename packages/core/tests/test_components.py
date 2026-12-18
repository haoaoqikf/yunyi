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
