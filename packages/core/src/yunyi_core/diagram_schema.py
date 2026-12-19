"""结构化流程、架构、状态、时序、甘特和实体关系图。"""

from datetime import date
import math

MAX_DIAGRAM_NODES = 24
MAX_DIAGRAM_EDGES = 36
MAX_DIAGRAM_GROUPS = 8
MAX_GANTT_TASKS = 16
MAX_GANTT_DAYS = 1461
MAX_ER_ENTITIES = 12
MAX_ER_RELATIONS = 24
MAX_ER_COLUMNS = 12
_ID = {"type": "string", "pattern": r"^[A-Za-z][A-Za-z0-9_-]{0,31}$"}
_DATE = {"type": "string", "pattern": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}
_CARDINALITY = {"enum": ["1", "0..1", "0..*", "1..*"]}


def _label(limit):
    return {"type": "string", "minLength": 1, "maxLength": limit, "pattern": r"\S"}


def _object(properties, required):
    return {"type": "object", "properties": properties,
            "required": list(required), "additionalProperties": False}


def _array(items, limit, minimum=0):
    return {"type": "array", "items": items, "minItems": minimum, "maxItems": limit}


DIAGRAM_NODE_FIELDS = {
    "kind": {"enum": ["flow", "architecture", "state", "sequence", "gantt", "er"]},
    "title": _label(80),
    "direction": {"enum": ["down", "right"]},
    "flowLanes": {"type": "integer", "minimum": 1, "maximum": 5},
    "nodes": _array(_object({
        "id": _ID, "label": _label(54), "detail": _label(100),
        "shape": {"enum": ["process", "decision", "terminal", "initial", "final"]},
        "group": _ID,
        "rank": {"type": "integer", "minimum": 0, "maximum": 23},
        "lane": {"type": "integer", "minimum": 0, "maximum": 4},
        "start": _DATE, "end": _DATE, "progress": {"type": "number", "minimum": 0, "maximum": 100},
        "attributes": _array(_object({
            "name": _label(42), "data_type": _label(28),
            "key": {"enum": ["primary", "foreign", "unique"]},
        }, ("name",)), MAX_ER_COLUMNS, 1),
    }, ("id", "label")), MAX_DIAGRAM_NODES),
    "edges": _array(_object({
        "from": _ID, "to": _ID, "label": _label(24),
        "from_cardinality": _CARDINALITY, "to_cardinality": _CARDINALITY,
    }, ("from", "to")), MAX_DIAGRAM_EDGES),
    "groups": _array(_object({
        "id": _ID, "label": _label(40),
    }, ("id", "label")), MAX_DIAGRAM_GROUPS),
}
DIAGRAM_NODE_REQUIRED = ("kind", "nodes", "edges")


def diagram_issue(node):
    """验证节点/分组引用与边身份；回路与自环是流程图的合法结构。"""
    groups = [group["id"] for group in node.get("groups", ())]
    ids = [item["id"] for item in node["nodes"]]
    group_ids, node_ids = set(groups), set(ids)
    if not ids:
        return "图形至少需要一个节点"
    if len(node_ids) != len(ids):
        return "nodes 中每个 id 必须唯一"
    if len(group_ids) != len(groups):
        return "groups 中每个 id 必须唯一"
    if any(item["group"] not in group_ids for item in node["nodes"] if "group" in item):
        return "nodes 中的 group 必须引用已声明的分组"
    kind = node["kind"]
    lanes = node.get("flowLanes")
    if lanes is not None:
        if kind != "flow":
            return "flowLanes 只用于流程图"
        slots = {(item.get("rank"), item.get("lane")) for item in node["nodes"]}
        if any(rank is None or lane is None for rank, lane in slots):
            return "声明 flowLanes 后每个节点都需要 rank 和 lane"
        if any(lane >= lanes for _, lane in slots):
            return "节点 lane 不能越界，须小于 flowLanes"
        if len(slots) != len(ids):
            return "流程图节点的 rank 和 lane 位置不能重叠"
    elif any(item.keys() & {"rank", "lane"} for item in node["nodes"]):
        return "rank 和 lane 仅用于已声明泳道的流程图"
    initial = [item["id"] for item in node["nodes"] if item.get("shape") == "initial"]
    final = {item["id"] for item in node["nodes"] if item.get("shape") == "final"}
    if kind == "state":
        if len(initial) > 1 or groups or any(item.get("shape") == "decision" for item in node["nodes"]):
            return "状态图至多有一个 initial 节点，不能使用分组或 decision 节点"
    elif initial or final:
        return "initial 和 final 只用于状态图；流程图起止节点使用 terminal"
    if kind == "sequence" and (
        groups or not 2 <= len(ids) <= 8 or not 1 <= len(node["edges"]) <= 24
        or node.get("direction") == "right"
    ):
        return "时序图需要 2 至 8 个参与方和 1 至 24 条消息，不能使用分组或 direction=right"
    if any(
        (kind != "gantt" and task.keys() & {"start", "end", "progress"})
        or (kind != "er" and "attributes" in task)
        for task in node["nodes"]
    ):
        return "start、end、progress 只用于甘特图，attributes 只用于 ER 图"
    if kind == "gantt" and not _check_gantt(node):
        return "甘特图须满足任务数量、日期范围、起止顺序及进度约束"
    if kind == "er" and not _check_er(node):
        return "ER 图须为实体声明唯一的属性名，并为每条关系填写两端基数"
    seen = set()
    for index, edge in enumerate(node["edges"]):
        pair = (edge["from"], edge["to"])
        cardinalities = edge.keys() & {"from_cardinality", "to_cardinality"}
        if cardinalities and kind != "er":
            return "from_cardinality、to_cardinality 只用于 ER 图"
        if kind == "architecture":
            # The same organizations can be related in several distinct ways.
            identity = (*pair, edge.get("label", "").strip())
        else:
            identity = (*pair, edge.get("label")) if kind == "er" else pair
        for field in ("from", "to"):
            if edge[field] not in node_ids:
                return f"edges[{index}].{field} 必须引用 nodes 中已声明的 id"
        if kind != "sequence" and identity in seen:
            return f"edges[{index}] 与前面的连线重复"
        if pair[0] in final or pair[1] in initial:
            return f"edges[{index}] 不能从终态引出或连入初态"
        seen.add(identity)
    if kind == "gantt" and not _acyclic(node["edges"], node_ids):
        return "甘特图的任务依赖不能成环"
    return None


def _check_gantt(node):
    if len(node["nodes"]) > MAX_GANTT_TASKS or node.get("direction"):
        return False
    spans = []
    for task in node["nodes"]:
        if "shape" in task or "start" not in task or "end" not in task:
            return False
        progress = task.get("progress")
        if progress is not None and not math.isfinite(progress):
            return False
        try:
            start, end = date.fromisoformat(task["start"]), date.fromisoformat(task["end"])
        except ValueError:
            return False
        if end < start:
            return False
        spans.append((start, end))
    return (max(end for _, end in spans) - min(start for start, _ in spans)).days + 1 <= MAX_GANTT_DAYS


def _acyclic(edges, node_ids):
    inbound = {id: 0 for id in node_ids}
    outbound = {id: [] for id in node_ids}
    for edge in edges:
        outbound[edge["from"]].append(edge["to"])
        inbound[edge["to"]] += 1
    queue = [id for id, count in inbound.items() if count == 0]
    for id in queue:
        for following in outbound[id]:
            inbound[following] -= 1
            if not inbound[following]:
                queue.append(following)
    return len(queue) == len(node_ids)


def _check_er(node):
    if (len(node["nodes"]) > MAX_ER_ENTITIES or len(node["edges"]) > MAX_ER_RELATIONS
        or node.get("groups") or node.get("direction")):
        return False
    for entity in node["nodes"]:
        attributes = entity.get("attributes")
        if not attributes or entity.keys() & {"shape", "group"}:
            return False
        names = {column["name"].strip().casefold() for column in attributes}
        if len(names) != len(attributes):
            return False
    return all("from_cardinality" in edge and "to_cardinality" in edge for edge in node["edges"])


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
