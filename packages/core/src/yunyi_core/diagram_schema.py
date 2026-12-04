"""结构化流程、架构、状态和时序图：仅数据，布局由桌面端决定。"""

MAX_DIAGRAM_NODES = 24
MAX_DIAGRAM_EDGES = 36
MAX_DIAGRAM_GROUPS = 8
_ID = {"type": "string", "pattern": r"^[A-Za-z][A-Za-z0-9_-]{0,31}$"}


def _label(limit):
    return {"type": "string", "minLength": 1, "maxLength": limit, "pattern": r"\S"}


def _object(properties, required):
    return {"type": "object", "properties": properties,
            "required": list(required), "additionalProperties": False}


def _array(items, limit, minimum=0):
    return {"type": "array", "items": items, "minItems": minimum, "maxItems": limit}


DIAGRAM_NODE_FIELDS = {
    "kind": {"enum": ["flow", "architecture", "state", "sequence"]},
    "title": _label(80),
    "direction": {"enum": ["down", "right"]},
    "nodes": _array(_object({
        "id": _ID, "label": _label(54), "detail": _label(100),
        "shape": {"enum": ["process", "decision", "terminal", "initial", "final"]},
        "group": _ID,
    }, ("id", "label")), MAX_DIAGRAM_NODES, 1),
    "edges": _array(_object({
        "from": _ID, "to": _ID, "label": _label(24),
    }, ("from", "to")), MAX_DIAGRAM_EDGES),
    "groups": _array(_object({
        "id": _ID, "label": _label(40),
    }, ("id", "label")), MAX_DIAGRAM_GROUPS),
}
DIAGRAM_NODE_REQUIRED = ("kind", "nodes", "edges")


def check_diagram(node):
    """验证节点/分组引用与边身份；回路与自环是流程图的合法结构。"""
    groups = [group["id"] for group in node.get("groups", ())]
    ids = [item["id"] for item in node["nodes"]]
    group_ids, node_ids = set(groups), set(ids)
    if len(group_ids) != len(groups) or len(node_ids) != len(ids):
        return False
    if any(item["group"] not in group_ids for item in node["nodes"] if "group" in item):
        return False
    kind = node["kind"]
    initial = [item["id"] for item in node["nodes"] if item.get("shape") == "initial"]
    final = {item["id"] for item in node["nodes"] if item.get("shape") == "final"}
    if kind == "state":
        if len(initial) > 1 or groups or any(item.get("shape") == "decision" for item in node["nodes"]):
            return False
    elif initial or final:
        return False
    if kind == "sequence" and (
        groups or not 2 <= len(ids) <= 8 or not 1 <= len(node["edges"]) <= 24
        or node.get("direction") == "right"
    ):
        return False
    seen = set()
    for edge in node["edges"]:
        pair = (edge["from"], edge["to"])
        if (pair[0] not in node_ids or pair[1] not in node_ids
            or (kind != "sequence" and pair in seen)
            or pair[0] in final or pair[1] in initial):
            return False
        seen.add(pair)
    return True


DIAGRAM_EXAMPLE = {
    "type": "diagram", "kind": "flow", "title": "校验流程",
    "nodes": [
        {"id": "input", "label": "输入", "shape": "terminal"},
        {"id": "check", "label": "校验成功？", "shape": "decision"},
        {"id": "done", "label": "保存"},
    ],
    "edges": [
        {"from": "input", "to": "check"},
        {"from": "check", "to": "done", "label": "是"},
        {"from": "check", "to": "input", "label": "否，修改"},
    ],
}
