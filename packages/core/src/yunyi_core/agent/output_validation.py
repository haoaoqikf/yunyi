"""按请求核对面板结构及图表、明细的一致性。"""
import re


def required_nodes(requested, wants, native_panel, panel_followup, panel_series_followup):
    kinds = (
        ("chart", ("折线图", "曲线", "柱状图", "散点图", "瀑布图", "漏斗图", "桑基图", "关系图", "热力图", "箱线图")),
        ("slider", ("滑杆", "滑块", "滑条")),
        ("range", ("区间滑块", "区间滑杆", "双端滑块")),
        ("input", ("文本输入框", "文本输入控件")),
        ("multi", ("多选控件", "多选框")),
        ("date", ("日期选择器", "时间选择器")),
        ("button", ("提交按钮",)),
        ("diagram", ("流程图", "时序图", "状态图", "架构图", "甘特图", "ER 图", "ER图")),
    )
    required = {kind for kind, words in kinds if native_panel and wants(words)}
    if "range" in required and not re.search(r"(?<!区间)(?<!双端)滑[杆块条]", requested):
        required.discard("slider")
    if panel_followup and panel_followup["interactive"]:
        required.add("slider")
    if panel_series_followup:
        required.update({"chart", "slider"})
    if native_panel and "diagram" not in required and wants(("图表",)):
        required.add("chart")
    return required


def walk_layout(node):
    pending = [node]
    while pending:
        node = pending.pop()
        yield node
        children = node.get("children")
        if isinstance(children, list):
            pending.extend(child for child in children if isinstance(child, dict))


def visual_nodes(node):
    return ((child.get("type"), child.get("kind")) for child in walk_layout(node))


def linked_metrics(layout):
    return sum(node.get("type") == "metric" and isinstance(node.get("value"), dict)
               and "expr" in node["value"] for node in walk_layout(layout))


def discard_conflicting_tables(parts):
    """只核对分类和系列名能一一对应的图表与明细，不猜测汇总口径。"""
    def split_label(value):
        match = re.search(r"\s*[（(]([^）)]+)[）)]\s*$", value)
        return (value[:match.start()].strip(), match[1].strip()) if match else (value.strip(), "")
    numeric = re.compile(r"-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?")
    reference = {}
    for part in parts:
        for chart in walk_layout(part["layout"]):
            if chart["type"] != "chart" or chart.get("kind") not in ("line", "bar"):
                continue
            categories = chart.get("categories")
            if not categories or len(set(categories)) != len(categories):
                continue
            for series in chart.get("series", []):
                values = series.get("values")
                if not values or len(values) != len(categories) or any(type(v) not in (int, float) for v in values):
                    continue
                key, unit_in_label = split_label(series["label"])
                unit = series.get("unit") or (chart.get("y") or {}).get("unit") or unit_in_label
                reference[key] = (dict(zip(categories, values)), unit) if key not in reference else None

    def mismatch(table):
        columns = table["columns"]
        rows = table["rows"]
        keys = [row[0] for row in rows]
        if len(set(keys)) != len(keys):
            return False
        for index, title in enumerate(columns[1:], 1):
            label, unit = split_label(title)
            entry = reference.get(label)
            if not entry:
                continue
            series, series_unit = entry
            if set(keys) != set(series) or (unit and series_unit and unit != series_unit):
                continue
            values = [row[index].strip() for row in rows]
            if all(numeric.fullmatch(value) for value in values) and any(
                float(value.replace(",", "")) != series[key] for key, value in zip(keys, values)
            ):
                return True
        return False

    removed = False
    def clean(node):
        nonlocal removed
        if node["type"] == "table" and mismatch(node):
            removed = True
            return None
        if "children" in node:
            children = [value for child in node["children"] if (value := clean(child)) is not None]
            return {**node, "children": children} if children else None
        return node
    clean_parts = []
    for part in parts:
        layout = clean(part["layout"])
        if layout:
            clean_parts.append({**part, "layout": layout})
    return clean_parts, removed
