"""回答组件登记表：协议镜像与模型提示都从同一份登记派生。"""

import json
from pathlib import Path

from yunyi_core.components import (
    ARRAY_LIMITS,
    BY_TYPE,
    COMPONENTS,
    MAX_COMPONENTS,
    component_definition,
    components_definition,
    example_json,
    normalized_component,
    panel_node_definition,
)
from yunyi_core.replies import PRESENTATION

SCHEMA = json.loads(
    (Path(__file__).parents[2] / "protocol/schemas/v1.json").read_text(encoding="utf-8")
)


def test_protocol_mirror_matches_registry():
    # 镜像由 scripts/sync-protocol-schema.py 生成；跑一次就能修好这里的差异。
    assert SCHEMA["definitions"]["component"] == component_definition()
    assert SCHEMA["definitions"]["components"] == components_definition()
    assert SCHEMA["definitions"]["panelNode"] == panel_node_definition()
    assert components_definition()["maxItems"] == MAX_COMPONENTS


def test_every_example_passes_the_same_validation_as_model_output():
    for spec in COMPONENTS:
        result = normalized_component(spec.example)
        assert result is not None, spec.type
        if spec.prepare is None:
            assert result == spec.example, spec.type


def test_prompt_is_generated_from_the_registry():
    for spec in COMPONENTS:
        assert spec.rule in PRESENTATION, spec.type
    # 组合示例取自 steps 与 comparison，其余类型各给一行示例。
    combined = example_json(
        [BY_TYPE["steps"].example, BY_TYPE["comparison"].example]
    )
    assert combined in PRESENTATION
    for kind in ("curve", "bar", "linear_motion", "panel"):
        assert example_json(BY_TYPE[kind].example) in PRESENTATION


def test_limits_come_from_the_schema_alone():
    assert ARRAY_LIMITS["items"] == 12
    assert ARRAY_LIMITS["rows"] == 20
    assert ARRAY_LIMITS["points"] == 60
    assert ARRAY_LIMITS["categories"] == ARRAY_LIMITS["values"] == 12


def test_unknown_and_malformed_types_are_rejected_without_raising():
    for part in ({"type": "bar-chart"}, {"type": ["bar"]}, {"type": "bar"}, None, []):
        assert normalized_component(part) is None
