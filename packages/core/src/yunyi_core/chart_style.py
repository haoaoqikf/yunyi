"""Apply narrow, appearance-only requests to identified charts, without a model call."""

import re
from copy import deepcopy

from .chart_schema import batch_chart_appearance, clean_chart_appearance
from .errors import UserError

PALETTES = {
    "蓝": "blue", "深蓝": "#2555A5", "浅蓝": "#5795D6", "橙": "orange", "青绿": "teal",
    "青": "teal", "紫": "purple", "灰": "neutral", "冷": "cool", "暖": "warm",
    "红": "#B13A54", "绿": "#177657", "粉": "#A84171", "黄": "#896600",
}
_HEX = r"#[0-9a-fA-F]{6}"
_NAMED = "|".join(sorted(PALETTES, key=len, reverse=True))
_COLOR = rf"(?:{_HEX}|(?:{_NAMED})(?:色(?:系|调)?|调)?)"
_EDIT = re.compile(
    rf"^(?:(?:请|麻烦|帮我)\s*)*(?:(?P<report>整份(?:报告|财报)(?:中|里)|所有图(?:表)?(?:中|里))\s*)?"
    rf"(?:(?:只|单独)\s*)?(?:把|将)?\s*(?P<target>[\w .·（）()—-]{{1,62}}?)\s*(?:的(?:颜色|配色))?\s*"
    rf"(?:改为|改成|换成|换为|调整为|设为|用)\s*(?P<color>{_COLOR})\s*"
    r"(?:[，,]\s*(?:其他|其余|其它)(?:保持原样|不变|别动|不要改))?[。！!]?\s*$"
)
# A mixed request must fall through to the full agent instead of silently losing steps.
_MIXED = re.compile(r"然后|顺便|同时|并且|重新|再画|生成|导出|保存|搜索|分析|提高|降低|计算|移动")
_ALL = {"全部图", "所有图", "所有图表", "这几张图", "整组", "全部图表", "整份报告", "整份财报"}
_CURRENT = {"这张图", "这个图", "这张图表", "当前图", "当前图表", "它", "柱状图", "图表"}
_DIRECT_SUFFIX = re.compile(rf"[，,]\s*(?:配色(?:用|为)|用|颜色(?:用|为))\s*({_COLOR})\s*$")


def _color(value):
    return value.lower() if value.startswith("#") else PALETTES[value.removesuffix("系").removesuffix("调").removesuffix("色")]


def style_intent(text):
    """A strict subset; compound instructions still go to the normal Agent."""
    if not isinstance(text, str) or len(text) > 110 or _MIXED.search(text):
        return None
    match = _EDIT.fullmatch(text.strip())
    if not match:
        return None
    return match["target"].strip(), _color(match["color"]), bool(match["report"])


def direct_style(text):
    """Remove only a complete optional style suffix before numeric parsing."""
    match = _DIRECT_SUFFIX.search(text)
    if not match:
        return text, {}
    color = _color(match[1])
    return text[:match.start()].strip(), {"palette" if color in ("neutral", "cool", "warm") else "color": color}


def _labels(node):
    labels = {*node.get("categories", []), *node.get("yCategories", []), *node.get("graphNodes", []),
              *(series["label"] for series in node.get("series", []))}
    pending = [entry for series in node.get("series", []) for entry in series.get("tree", [])]
    while pending:
        entry = pending.pop()
        labels.add(entry["label"])
        pending.extend(entry.get("children", []))
    return labels


def _chart_targets(components):
    for index, part in enumerate(components):
        if part.get("type") != "panel":
            continue
        stack = [part.get("layout", {})]
        while stack:
            node = stack.pop()
            if node.get("type") == "chart":
                yield index, node.get("title") or part.get("title", ""), node
            else:
                stack.extend(reversed(node.get("children", [])))


def apply_style(components, text, block=None):
    request = style_intent(text)
    if request is None:
        return None
    target, color, report = request
    result = deepcopy(components)
    charts = list(_chart_targets(result))
    if not charts:
        raise UserError("当前回答没有可调色的图表。")

    entity = report and target not in _ALL
    if entity:
        chosen = [(title, node) for _, title, node in charts if target in _labels(node)]
    elif target in _ALL:
        chosen = [(title, node) for _, title, node in charts]
    elif target in _CURRENT:
        chosen = [(title, node) for index, title, node in charts if block is None or block == index]
    else:
        name = target.removesuffix("图表").removesuffix("图").strip()
        chosen = [(title, node) for _, title, node in charts if title == target or title == name]
        if not chosen and name:
            chosen = [(title, node) for _, title, node in charts if name in title]
    if not chosen:
        raise UserError("没找到对应的图或类别。可以说出完整图表标题。")
    if not (entity or target in _ALL) and len(chosen) != 1:
        raise UserError("匹配到多张图，请说完整图表标题，或先展开要修改的那张。")

    changed = []
    accepted = 0
    for title, node in chosen:
        before = node.get("appearance", {})
        patch = dict(before)
        if entity:
            patch["colors"] = {target: color, **{name: value for name, value in before.get("colors", {}).items()
                                                   if name != target}}
            if before.get("colorBy") in (None, "uniform"):
                patch["colorBy"] = "series" if any(s["label"] == target for s in node["series"]) else "category"
        else:
            # An explicit chart-wide edit wins over its previous per-label paints.
            patch.pop("colors", None)
            if color in ("neutral", "cool", "warm"):
                patch.pop("color", None)
                patch["palette"] = color
            else:
                patch["color"] = color
        after = clean_chart_appearance(patch, node)
        key = "colors" if entity else "palette" if color in ("neutral", "cool", "warm") else "color"
        if key not in after or entity and target not in after[key]:
            continue
        accepted += 1
        if after != before:
            node["appearance"] = after
            changed.append(title)
    if not accepted:
        raise UserError("这类图表不支持这个配色参数，已保留原图。")
    return result, changed


def assign_default_appearance(parts, *, start=0):
    """Apply the shared no-model fallback only to still-unstyled static figures."""
    positions = [index for index, part in enumerate(parts)
                 if part["layout"]["type"] == "chart" and not part.get("state") and not part.get("period_binding")]
    if len(positions) < 3:
        return parts
    result = list(parts)
    entities = {}
    for rank, index in enumerate(positions):
        panel = parts[index]
        node = panel["layout"]
        if index < start or node.get("palette"):
            continue
        appearance = batch_chart_appearance(node, None, node.get("appearance"), index=rank,
                                            count=len(positions), entities=entities)
        if appearance != node.get("appearance"):
            result[index] = {**panel, "layout":{**node, "appearance":appearance}}
    return result
