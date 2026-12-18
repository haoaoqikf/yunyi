"""Compile complete, unambiguous chart requests without involving a model."""

import re
from decimal import Decimal
from math import isfinite

from .components import normalized_component
from .chart_style import direct_style

_KIND = r"柱(?:状)?图|条形图|折线图|线图"
_REQUEST = re.compile(
    rf"^(?:(?:请|麻烦|帮我|给我)\s*){{0,2}}(?:"
    rf"用(?:一张)?(?P<prefix>{_KIND})(?:来)?\s*(?:画出?|绘制|展示|显示|呈现|表示|看(?:看|一下)?)\s*"
    rf"|(?:画出?|绘制|生成|做|出|展示)(?:一张|一份|一个)?\s*(?P<only>{_KIND})\s*[:：]\s*)"
)
_END = re.compile(
    rf"(?:\s*[，,]\s*|\s*)(?:请|帮我|给我)?\s*"
    rf"(?:(?:用|做成|画成|绘制成|绘制|画|做|生成)(?:一张|一份|一个)?\s*)(?P<kind>{_KIND})\s*$"
)
_NO_FETCH = re.compile(
    r"(?:(?:只|仅)(?:用|使用|依据|根据)(?:我给的|我提供的|给定的|给定|上述|下面的|以下|这些|本轮提供的)(?:数据|数字|数值)"
    r"|(?:不要|无需|不用|不|别)(?:联网(?:搜索|查找|查资料|取数)?|(?:查(?:询|找)?|搜索|检索|获取|取)(?:外部|网上|网络|其他|额外)(?:资料|数据|信息))"
    r"|不生成网页)"
)
# A deterministic route must not take over tasks which require analysis or other work.
_OTHER_ACTION = re.compile(
    r"联网|上网|搜索|检索|查找|查询|读取|下载|导出|保存|上传|发送|执行|删除|重算|预测|"
    r"比较|对比|分析|解释|总结|推测|换算|累计|总计|合计|平均|参考|示例|根据|百分比|记住|授权|撤销|发邮件|发布|启动|"
    r"环比|同比|排序|堆叠|横向|竖向|配色|颜色|单位换|https?|文件|网页|饼图|散点图|"
    r"大约|大概|差不多|超过|不少于|少于|至少|至多|最多|近似|可能|将近|未到|不是|未知|约(?=[0-9])"
)
_NAME = r"[\u3400-\u9fffA-Za-z][\u3400-\u9fffA-Za-z0-9 _-]{0,30}"
_VALUE = r"[+\-]?[0-9]{1,14}(?:\.[0-9]{1,12})?"
_UNIT = r"万亿元|亿元|万元|万件|万单|万人|万台|人民币|美元|欧元|小时|分钟|公里|千米|毫米|千克|公斤|摄氏度|百分点|个|件|单|台|人|元|吨|秒|米|日|天|次|度|笔|套|辆|本|册|分|%|℃|kg|km|cm|mm|ms"
# An explicit date label may contain digits; unmarked numbers cannot become labels.
_LABEL = r"(?:第?[0-9]{1,4}(?:年|月|日|天|周|季|季度|期|组|档|班)|[0-9]{1,2}月[0-9]{1,2}[日号]|[0-9]{4}年[0-9]{1,2}月|[0-9]{4}-[0-9]{2}(?:-[0-9]{2})?|[\u3400-\u9fffA-Za-z][\u3400-\u9fffA-Za-z0-9 _-]{0,19}?)"
_POINT = re.compile(
    rf"(?P<label>{_LABEL})\s*(?P<separator>[:：=]|是|为)?\s*(?P<value>{_VALUE})\s*(?P<unit>{_UNIT})?"
)
_TRAILING_RANGE = re.compile(r"[0-9]\s*-$")
_WIDTH = str.maketrans("０１２３４５６７８９＋－．％−", "0123456789+-.%-")


def _parse_clause(text):
    text, appearance = direct_style(text)
    intro = _REQUEST.match(text)
    if intro:
        kind = intro.group("prefix") or intro.group("only")
        text = text[intro.end():]
    elif ending := _END.search(text):
        kind = ending["kind"]
        text = re.sub(r"^(?:(?:请|帮我)\s*)?(?:把|将)\s*", "", text[:ending.start()])
    else:
        return None
    horizontal = kind == "条形图"
    kind = "line" if kind in {"折线图", "线图"} else "bar"
    text = text.strip()
    if _OTHER_ACTION.search(text):
        return None

    # A title before a colon is only a metric when the rest is a full data list.
    # "周一:12、周二:18" is a valid labeled list, so try that before splitting its colon.
    for metric, values in [(None, text), *_metric_variants(text)]:
        tokens = re.split(r"\s*[、，,]\s*", values)
        if not 2 <= len(tokens) <= 24:
            continue
        points = [_POINT.fullmatch(point.strip()) for point in tokens]
        if not all(points):
            continue
        # Do not reinterpret a range as a category and value. Whitespace
        # can leave the dash in either the value or the implicit label.
        if any(not point["separator"] and (
            _TRAILING_RANGE.search(point["label"].rstrip())
            or point["label"].rstrip()[-1:].isdigit() and (
                point.end("label") == point.start("value") or point["value"].startswith("-")
            )
        ) for point in points):
            continue
        categories = [point["label"].strip() for point in points]
        units = {point["unit"] for point in points}
        if len(units) != 1 or len(set(categories)) != len(categories):
            continue
        numbers = [Decimal(point["value"]) for point in points]
        data = [int(value) if value == value.to_integral_value() else float(value) for value in numbers]
        if not all(isfinite(value) and abs(value) < 2**53 and Decimal(str(value)) == original
                   for value, original in zip(data, numbers)):
            continue
        name = metric or "数值"
        title = metric or ("数据折线图" if kind == "line" else "数据条形图" if horizontal else "数据柱状图")
        layout = {"type": "chart", "kind": kind, "title": title,
                  "x": {"label": "类别"}, "y": {"label": name, "unit": next(iter(units)) or ""},
                  "categories": categories, "series": [{"label": name, "values": data}]}
        if appearance:
            layout["appearance"] = appearance
        if horizontal:
            layout["horizontal"] = True
        return normalized_component({"type": "panel", "title": title, "layout": layout})
    return None


def _metric_variants(text):
    """Try only a single, explicit metric prefix; never guess labels or units."""
    if match := re.fullmatch(rf"({_NAME})\s*[:：]\s*(.+)", text):
        return [(match[1].strip(), match[2])]
    return []


def compile_direct_charts(text):
    """Return 1–4 original-data panels, or None if any content needs interpretation."""
    if not isinstance(text, str) or not 1 <= len(text) <= 2000:
        return None
    panels = []
    for clause in re.split(r"[；;。！!\n]+", text.strip().translate(_WIDTH)):
        # Comma-separated source instructions are valid only at either edge.
        pieces = re.split(r"\s*[，,]\s*", clause.strip())
        while pieces and _NO_FETCH.fullmatch(pieces[0]):
            pieces.pop(0)
        while pieces and _NO_FETCH.fullmatch(pieces[-1]):
            pieces.pop()
        if not pieces or not any(pieces):
            continue
        if len(panels) >= 4 or not (panel := _parse_clause("，".join(pieces))):
            return None
        panels.append(panel)
    if not panels or len({p["title"] for p in panels}) != len(panels):
        return None
    return panels
