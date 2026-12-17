"""Reuse validated result panels for local, presentation-only follow-ups."""

import json
from decimal import Decimal
import re

from .components import MAX_COMPONENTS, normalized_component

# The deterministic shortcut is deliberately narrower than the model's ability
# to plan any workspace. Unknown or combined requests stay with the Agent.
_LAYOUT = re.compile(
    r"(?:请|帮我|麻烦)?\s*把(?:刚才(?:的)?|上一轮(?:的)?|当前(?:的)?|已有(?:的)?|上面(?:的)?)?"
    r"(?:这些图表|这几张图|图表|图形|当前结果|两家公司的(?:各种)?财务信息)"
    r"(?:给我)?(?:铺[满开](?:到?(?:整个)?(?:界面|主区|屏幕)(?:上)?)?|"
    r"(?:全屏|全宽|同屏|并排)(?:显示|展示|呈现|排布)?)[，,\s]*"
    r"(?:(?:主要|优先|尽量|都)?(?:以图表的形式|用图表(?:展示|呈现|表示)?))?[。！!\s]*"
)


def visual_layout_only(text):
    return isinstance(text, str) and len(text) <= 120 and _LAYOUT.fullmatch(text) is not None


def existing_visual_workspace(db, mid):
    row = db.execute("SELECT body,item,detail FROM message WHERE id=? AND role='用户'", (mid,)).fetchone()
    if not row:
        return None
    text, item = row["body"], row["item"]
    detail = json.loads(row["detail"] or "{}")
    if (not visual_layout_only(text)
            or any(detail.get(key) for key in ("work_scene", "table_context", "analysis_basis", "workspace", "focus"))):
        return None
    if db.execute("SELECT 1 FROM message_resource WHERE message=? LIMIT 1", (mid,)).fetchone():
        return None
    # Require the immediately preceding question in the same conversation to
    # have a finished answer. Never fall back to an older unrelated report.
    prior = db.execute("""SELECT id FROM message WHERE id<? AND role='用户' AND item IS ?
                          ORDER BY id DESC LIMIT 1""", (mid, item)).fetchone()
    if not prior:
        return None
    answer = db.execute("""SELECT id,body,detail FROM message WHERE reply_to=? AND role='云仪'
                           AND status='完成' ORDER BY id DESC LIMIT 1""", (prior["id"],)).fetchone()
    if not answer:
        return None
    parts = json.loads(answer["detail"] or "{}").get("components") or []
    if not isinstance(parts, list):
        return None
    cards = []
    for part in parts[:MAX_COMPONENTS]:
        panel = normalized_component(part)
        # Don't move an editable/control-dependent visualization off its owners.
        if not panel or panel.get("state"):
            continue
        stack = [panel["layout"]]
        while stack and len(cards) < 4:
            node = stack.pop()
            if node["type"] in {"vstack", "grid", "row", "group"}:
                stack.extend(reversed(node.get("children", [])))
            elif node["type"] == "chart":
                title = node.get("title") or panel["title"]
                if len(title) > 60 or any(card["title"] == title for card in cards):
                    continue
                card = normalized_component({"type": "panel", "title": title, "layout": node})
                if card:
                    cards.append(card)
    if len(cards) < 2:
        return None
    return text, item, answer["id"], cards

# This is a generic transport for explicitly written numeric sequences, not a
# financial template. Data which cannot be tied to an exact sequence stays
# with the ordinary Agent.
_SERIES = re.compile(r"(?<![A-Za-z0-9./])[-+]?\d+(?:\.\d+)?(?:\s*/\s*[-+]?\d+(?:\.\d+)?){1,23}(?![A-Za-z0-9./])")


def numeric_chart_evidence(db, mid):
    """Only explicit, bounded same-axis material goes to the reference-only planner."""
    row = db.execute("SELECT body,item,detail FROM message WHERE id=? AND role='用户'", (mid,)).fetchone()
    if not row:
        return None
    detail = json.loads(row["detail"] or "{}")
    if any(detail.get(key) for key in ("work_scene", "table_context", "analysis_basis", "workspace", "focus")):
        return None
    if db.execute("SELECT 1 FROM message_resource WHERE message=? LIMIT 1", (mid,)).fetchone():
        return None
    if visual_layout_only(row["body"]):
        prior = db.execute("""SELECT id,body,status FROM message WHERE id<? AND role='用户'
                              AND item IS ? ORDER BY id DESC LIMIT 1""", (mid, row["item"])).fetchone()
        if not prior or prior["status"] != "完成":
            return None
        source, message_id = prior["body"], prior["id"]
    else:
        # A self-contained data block followed by a pure layout request is also
        # available without a general Agent rewriting the supplied values.
        body = row["body"].strip()
        boundary = list(re.finditer(r"[。\n]", body.rstrip("。！!")))
        if not boundary or not visual_layout_only(body[boundary[-1].end():].strip()):
            return None
        source, message_id = body[:boundary[-1].end()], mid
        sections = [part.strip() for part in re.split(r"[；;。\n]", source) if part.strip()]
        for section in sections:
            matches = list(_SERIES.finditer(section))
            if not matches:
                if not re.fullmatch(r"(?:统一)?单位\s*[:：]?\s*[\w%％]{1,16}", section):
                    return None
                continue
            # Each non-unit section must finish with the literal numeric
            # sequence. Extra actions belong to the general Agent.
            if not re.fullmatch(r"\s*(?:年|月|周|日)?\s*(?:[，,]\s*单位\s*[:：]?\s*[\w%％]{1,16})?", section[matches[-1].end():]):
                return None
            if re.search(r"https?://|查询|查找|查一下|核实|核对|解释|导出|保存|发送|删除|覆盖|更新|"
                         r"排序|计算|筛选|上传|下载|最新|实时|上网|联网|记住|授权|撤销|发邮件|发布|启动", section):
                return None
    if not 1 <= len(source) <= 1800:
        return None
    # A candidate requires repeated labelled series on the same axis.
    snippets = re.split(r"[；;。]+", source)
    entries = []
    for clause in snippets:
        previous = 0
        subject_scope = ""
        for match in _SERIES.finditer(clause):
            cells = [value.strip() for value in match[0].split("/")]
            label = clause[previous:match.start()].strip(" ，,、：:。")
            previous = match.end()
            if any(len(cell) > 16 for cell in cells):
                return None
            if not all(re.fullmatch(r"(?:19|20)\d{2}", cell) for cell in cells) and not subject_scope:
                subject_scope = label
            entries.append({"ref": len(entries) + 1, "label": label, "subject_scope": subject_scope, "cells": cells})
    if not 3 <= len(entries) <= 20:
        return None
    axes = [entry["ref"] for entry in entries if len(set(entry["cells"])) == len(entry["cells"])
            and all(re.fullmatch(r"(?:19|20)\d{2}", cell) for cell in entry["cells"])]
    if len(axes) != 1:
        return None
    stated_unit = re.search(r"单位\s*[:：]?\s*([\w%％]+)(?=[，,。；;\s])", source)
    return {"message": message_id, "source": source, "entries": entries, "axis": axes[0],
            "unit": stated_unit.group(1) if stated_unit else None}


def compile_numeric_plan(evidence, plan):
    """The model selects references only; the core never accepts model numbers."""
    from math import isfinite

    if not isinstance(plan, dict) or set(plan) != {"axis", "charts"}:
        return None
    axis = plan["axis"]
    if type(axis) is not int or axis != evidence["axis"]:
        return None
    categories = evidence["entries"][axis - 1]["cells"]
    charts = plan["charts"]
    if not isinstance(charts, list) or not 2 <= len(charts) <= 4:
        return None
    panels = []
    seen, used_refs = set(), set()
    for chart in charts:
        if not isinstance(chart, dict) or set(chart) != {"title", "kind", "unit", "series"}:
            return None
        title, kind, unit, series = (chart[key] for key in ("title", "kind", "unit", "series"))
        if (not isinstance(title, str) or not 1 <= len(title) <= 60 or title in seen
                or kind not in ("bar", "line") or not isinstance(unit, str) or len(unit) > 16
                or unit not in evidence["source"] or (evidence["unit"] is not None and unit != evidence["unit"])
                or not isinstance(series, list) or not 1 <= len(series) <= 6):
            return None
        seen.add(title)
        labels, values_by_series = set(), []
        for part in series:
            if not isinstance(part, dict) or set(part) != {"label", "ref"}:
                return None
            label, ref = part["label"], part["ref"]
            if not isinstance(label, str) or not 1 <= len(label) <= 32 or label in labels:
                return None
            if (type(ref) is not int or ref == axis or ref in used_refs
                    or not 1 <= ref <= len(evidence["entries"])):
                return None
            data = evidence["entries"][ref - 1]
            if label not in data["subject_scope"] or title not in data["label"] or len(data["cells"]) != len(categories):
                return None
            values = [float(cell) for cell in data["cells"]]
            if not all(isfinite(value) and Decimal(str(value)) == Decimal(cell)
                       for value, cell in zip(values, data["cells"])):
                return None
            used_refs.add(ref)
            labels.add(label)
            values_by_series.append({"label": label, "values": values})
        card = normalized_component({"type": "panel", "title": title, "layout": {
            "type": "chart", "kind": kind, "title": title,
            "x": {"label": "年份"}, "y": {"label": title, "unit": unit},
            "categories": categories, "series": values_by_series,
        }})
        if not card:
            return None
        panels.append(card)
    return panels
