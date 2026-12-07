"""全 231 对组合的独立响应：核心仍校验每个图块，不为测试开放新协议。"""

from copy import deepcopy
from itertools import combinations_with_replacement
import json
import os

from pair_charts import figures as charts
from pair_diagrams import figures as diagrams

GROUP_SIZE = 5
DENSE = {"heatmap", "sankey", "relation", "treemap"}


def build(group):
    items = charts() | diagrams()
    if os.environ.get("YUNYI_PAIR_CROSSING_SANKEY") == "1":
        # Four positive links between two origins and two destinations. Any
        # vertical ordering within those two columns leaves a crossing.
        chart = items["sankey"]
        chart["title"] = "两仓到两站的交叉调度"
        chart["graphNodes"] = ["北区仓", "南区仓", "甲站", "乙站"]
        chart["series"][0]["links"] = [[0, 2, 31], [0, 3, 13], [1, 2, 19], [1, 3, 29]]
    assert len(items) == 21 and len(charts()) == 15 and len(diagrams()) == 6
    pairs = []
    for i, (left, right) in enumerate(combinations_with_replacement(items, 2), 1):
        diagram_count = sum(items[k]["type"] == "diagram" for k in (left, right))
        label = ("statistical", "mixed", "engineering")[diagram_count]
        if label != group:
            continue
        a, b = deepcopy(items[left]), deepcopy(items[right])
        a["title"] = "甲 · " + a["title"]
        b["title"] = "乙 · " + b["title"]
        ident = f"P{i:03}"
        pairs.append((
            {"type": "panel", "title": ident,
             "layout": {"type": "row", "children": [a, b]}},
            {"id": ident, "kinds": [left, right], "group": label,
             "titles": [a["title"], b["title"]],
             "compact": bool(diagram_count or left in DENSE or right in DENSE)}
        ))
    assert len(pairs) == {"statistical": 120, "mixed": 90, "engineering": 21}[group]
    # Shared-renderer fixes can rerun exactly the combinations that contain a changed kind.
    selected = set(filter(None, os.environ.get("YUNYI_PAIR_KINDS", "").split(",")))
    if selected:
        assert selected <= items.keys(), "unknown pair filter"
        pairs = [pair for pair in pairs if selected.intersection(pair[1]["kinds"])]
    start = int(os.environ.get("YUNYI_PAIR_OFFSET", 0))
    stop = start + int(os.environ.get("YUNYI_PAIR_LIMIT", len(pairs)))
    assert 0 <= start < len(pairs) and stop > start
    responses, manifest = [], []
    pairs = pairs[start:stop]
    for begin in range(0, len(pairs), GROUP_SIZE):
        batch = pairs[begin:begin + GROUP_SIZE]
        headline = f"图形对照 {batch[0][1]['id']} 至 {batch[-1][1]['id']}"
        responses.append(json.dumps({"body": headline, "components": [panel for panel, _ in batch]},
                                    ensure_ascii=False))
        manifest.append({"headline": headline, "pairs": [row for _, row in batch]})
    return responses, manifest
