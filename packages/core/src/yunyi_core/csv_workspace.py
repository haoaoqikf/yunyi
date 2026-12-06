"""Read-only CSV projections over immutable local source revisions."""
import csv
from collections import defaultdict
from decimal import Decimal
import hashlib
import io
import re

from .errors import UserError

TITLE = "CSV 工作台"
SUPPORTED = {".csv"}
ACCEPTS_APPEND = True
ACTION_LABELS = {"csv_view": "应用 CSV 筛选和汇总"}
MAX_ROWS = 5000
VISIBLE_ROWS = 80
EVIDENCE_PER_ROW = 20
_FIELDS = ("group", "value", "subtract", "target", "filter", "equals")
_DECIMAL = re.compile(r"[+-]?(?:[0-9]{1,14}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})", re.ASCII)
_REVISION = re.compile(r"(?:请)?(?:更新|替换|修订)(?:这份|当前)?\s*(?:CSV|数据|来源)(?:\s*(?:数据|来源))?[。！!]?", re.I)


def append_matches(text):
    return _REVISION.fullmatch(text.strip()) is not None


def initial_selection(_text):
    return dict.fromkeys(_FIELDS, "")


def _read(raw):
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError as exc:
        raise UserError("请输入 UTF-8 编码的 CSV 文件（支持 BOM）。") from exc
    if "\x00" in text:
        raise UserError("CSV 包含无效的空字符。")
    try:
        reader = csv.reader(io.StringIO(text, newline=""), strict=True)
        header = [item.strip() for item in next(reader, [])]
        if (not 1 <= len(header) <= 20 or len(set(header)) != len(header)
                or any(not value or len(value) > 60 or any(ord(ch) < 32 for ch in value) for value in header)):
            raise UserError("CSV 首行必须是 1 至 20 个不同的非空列名，每个最多 60 字。")
        rows = []
        while True:
            first_line = reader.line_num + 1
            line = next(reader, None)
            if line is None:
                return header, rows
            if not line:
                continue
            if len(line) != len(header):
                raise UserError(f"CSV 第 {first_line} 行的字段数与表头不同。")
            if len(rows) >= MAX_ROWS:
                raise UserError(f"CSV 超过 {MAX_ROWS} 行，请先缩小文件范围。")
            rows.append((first_line, line))
    except csv.Error as exc:
        raise UserError(f"无法读取 CSV 第 {reader.line_num} 行附近的内容，请检查引号和分隔符。") from exc


def validate_upload(batch, selection=None):
    if len(batch) != 1:
        raise UserError("CSV 工作台一次只读一份文件；其他表请分开上传。")
    header, _rows = _read(batch[0][2])
    if selection:
        _options(selection, header)


def _options(args, header):
    if set(args) - {*_FIELDS, "_kind"} or any(not isinstance(value, str) for value in args.values()):
        raise UserError("CSV 筛选或汇总参数无效。")
    result = {key: args.get(key, "") for key in _FIELDS}
    if any(result[k] and result[k] not in header for k in _FIELDS[:-1]):
        raise UserError("当前 CSV 没有所选列。保留原工作台，请核对新表头或先清除该列的设置。")
    if len(result["equals"]) > 180 or (not result["filter"] and result["equals"]):
        raise UserError("请先选筛选列，筛选值最多 180 字，可留空以匹配空白单元格。")
    if not result["value"] and (result["group"] or result["subtract"] or result["target"]):
        raise UserError("请先选择要汇总的数值列。")
    return result


def apply(action, args, previous, state):
    if action != "csv_view" or set(args) != set(_FIELDS):
        raise UserError("CSV 工作台只接受明确的筛选与汇总操作。")
    selection = _options(args, state.get("csv", {}).get("columns", []))
    return None if all(selection[k] == previous.get(k, "") for k in _FIELDS) else selection


_FIELD = r'(?:「([^」]+)」|"([^"]+)"|\x60([^\x60]+)\x60|([^\s，,；;。]+))'


def followup(text, previous, state):
    """Explicit headers only. Text that does not match a local operation stays conversational."""
    text = text.strip().rstrip("。！!")
    next_selection = {k: previous.get(k, "") for k in _FIELDS}
    if re.fullmatch(r"(?:请)?(?:清除|取消)(?:CSV\s*)?筛选", text, re.I):
        next_selection.update(filter="", equals="")
    elif m := re.fullmatch(r"(?:请)?(?:CSV\s*)?筛选\s*" + _FIELD + r"\s*[=＝]\s*(.{0,180})", text, re.I):
        next_selection.update(filter=next(v for v in m.groups()[:4] if v is not None).strip(), equals=m[5].strip())
    elif m := re.fullmatch(r"(?:请)?按\s*" + _FIELD + r"\s*分组[，,；;\s]*汇总\s*" + _FIELD +
                           r"(?:[，,；;\s]*减去\s*" + _FIELD + r")?(?:[，,；;\s]*对照\s*" + _FIELD + r")?", text):
        cols = ["".join(v or "" for v in m.groups()[i:i + 4]).strip() for i in range(0, 16, 4)]
        next_selection.update(zip(("group", "value", "subtract", "target"), cols))
    else:
        return None
    return _options(next_selection, state.get("csv", {}).get("columns", []))


def _format(value):
    if value == 0:
        return "0"
    raw = format(value, "f")
    return raw.rstrip("0").rstrip(".") if "." in raw else raw


def _number(value, column, line):
    value = value.strip()
    if not value:
        return None
    if not _DECIMAL.fullmatch(value):
        raise UserError(f"第 {line} 行「{column}」不是受支持的十进制数；本次未生成汇总。")
    return Decimal(value)


def _trim(value, limit=180):
    return value if len(value) <= limit else value[:limit - 1] + "…"


_LATITUDE = {"lat", "latitude", "纬度", "北纬"}
_LONGITUDE = {"lon", "lng", "long", "longitude", "经度", "东经"}
_LOCATION_LABEL = {"name", "label", "site", "名称", "站点", "站点名称", "项目", "项目名称"}


def _geo_rows(headers, visible):
    """WGS84 decimal-degree columns; never infer coordinates from place names."""
    def choose(aliases):
        matches = [i for i, name in enumerate(headers) if name.casefold() in aliases]
        return matches[0] if len(matches) == 1 else None

    lat, lon = choose(_LATITUDE), choose(_LONGITUDE)
    if lat is None or lon is None:
        return None
    name = choose(_LOCATION_LABEL)
    points, unlocated = [], []
    for line, cells in visible:
        key = f"line_{line}"
        label = _trim((cells[name].strip() if name is not None else "") or f"第 {line} 行", 100)
        x, y = cells[lon].strip(), cells[lat].strip()
        if not x or not y:
            unlocated.append({"rowKey": key, "label": label, "reason": "missing"})
            continue
        if not _DECIMAL.fullmatch(x) or not _DECIMAL.fullmatch(y) or abs(Decimal(x)) > 180 or abs(Decimal(y)) > 90:
            unlocated.append({"rowKey": key, "label": label, "reason": "invalid"})
            continue
        points.append({"rowKey": key, "label": label, "longitude": float(x), "latitude": float(y)})
    return {"points": points, "unlocated": unlocated}


def project(sources, selection, read):
    source = sources[-1]
    resource = source["resource"]
    headers, input_rows = _read(read(resource))
    fields = {"csv": {"columns": headers}}
    options = _options(selection, headers)
    indices = {name: i for i, name in enumerate(headers)}
    group, measure, subtract, target, filter_col, equal = (options[k] for k in _FIELDS)
    filtered = [(line, values) for line, values in input_rows
                if not filter_col or values[indices[filter_col]] == equal]

    def evidence(line, cells):
        bits = (f"{key}：{_trim(cells[indices[key]], 72)}" for key in headers)
        return {"label": resource["name"], "locator": f"CSV 第 {line} 行",
                "resource": resource, "sha256": source["sha256"], "excerpt": _trim(" · ".join(bits), 520)}

    base_summary = f"{resource['name']} · {len(filtered)} / {len(input_rows)} 行"
    if filter_col:
        base_summary += f" · {filter_col} = {equal or '（空白）'}"
    if not measure or not filtered:
        cols = [{"key": f"c{i}", "label": label} for i, label in enumerate(headers)]
        rows = [{"key": f"line_{line}", "values": {f"c{i}": _trim(value) or "—" for i, value in enumerate(values)},
                 "evidence": [evidence(line, values)]} for line, values in filtered[:VISIBLE_ROWS]]
        result = base_summary + ("\n没有匹配的记录。" if not filtered else "\n原始视图，尚未汇总。")
        if len(filtered) > len(rows):
            result += f" 界面显示前 {len(rows)} 行，完整内容见原始 CSV。"
        geo = _geo_rows(headers, filtered[:VISIBLE_ROWS]) if not measure and rows else None
        return {"columns": cols, "rows": rows, "summary": result, "state": fields,
                **({"geography": geo} if geo is not None else {})}

    buckets = defaultdict(lambda: {"amount": Decimal(0), "plan": Decimal(0), "count": 0, "plans": 0, "rows": []})
    try:
        for line, cells in filtered:
            category = cells[indices[group]] if group else ""
            b = buckets[category]
            actual = _number(cells[indices[measure]], measure, line)
            offset = _number(cells[indices[subtract]], subtract, line) if subtract else Decimal(0)
            planned = _number(cells[indices[target]], target, line) if target else None
            # A blank operand is unknown, never an implicit zero.
            if actual is not None and offset is not None:
                b["amount"] += actual - offset
                b["count"] += 1
            if planned is not None:
                b["plan"] += planned
                b["plans"] += 1
            b["rows"].append((line, cells))
    except UserError as exc:
        return {"status": "failed", "columns": [], "rows": [], "state": fields, "summary": str(exc)}
    metric = f"{measure} − {subtract}" if subtract else measure
    total = sum((b["amount"] for b in buckets.values()), Decimal(0))
    total_target = sum((b["plan"] for b in buckets.values()), Decimal(0))
    inputs = sum(b["count"] for b in buckets.values())
    target_inputs = sum(b["plans"] for b in buckets.values())
    rows = []
    for category, b in list(buckets.items())[:VISIBLE_ROWS]:
        label = (_trim(category, 60) or "（空白）") if group else "全部"
        row = {"group": label, "value": _format(b["amount"]) if b["count"] else "—",
               "count": str(b["count"])}
        if target:
            row["target"] = _format(b["plan"]) if b["plans"] else "—"
        rows.append({"key": hashlib.sha256(category.encode()).hexdigest(), "values": row,
                     "evidence": [evidence(line, cells) for line, cells in b["rows"][:EVIDENCE_PER_ROW]]})
    summary = f"{base_summary}\n{metric}合计：{_format(total) if inputs else '—'}"
    if target:
        summary += f" · {target}合计：{_format(total_target) if target_inputs else '—'}"
        if inputs == len(filtered) == target_inputs and total_target != 0:
            summary += f" · 比值：{_format((total * 100 / total_target).quantize(Decimal('0.01')))}%"
    if inputs < len(filtered) or (target and target_inputs < len(filtered)):
        summary += "\n缺失值不计入各自的合计；有缺值时不计算比值。"
    if len(buckets) > len(rows):
        summary += f"\n界面列出前 {len(rows)} 组；合计按全部匹配行。"
    if any(len(b["rows"]) > EVIDENCE_PER_ROW for b in buckets.values()):
        summary += f"\n每组列出前 {EVIDENCE_PER_ROW} 条依据；完整内容见原始 CSV。"
    result = {"columns": [{"key": k, "label": v} for k, v in
                          [("group", group or "范围"), ("value", _trim(metric, 100)),
                           *((("target", target),) if target else ()), ("count", "参与计算行数")]],
              "rows": rows, "summary": summary, "state": fields}
    names = [category or "（空白）" for category in buckets]
    if (group and 2 <= len(buckets) <= 24 and inputs and len(names) == len(set(names))
            and all(len(name) <= 40 for name in names)):
        valid = list(buckets.values())
        series = [{"label": "汇总", "values": [float(b["amount"]) if b["count"] else None for b in valid]}]
        result["visual"] = {"type": "panel", "title": "分组汇总", "layout": {
            "type": "chart", "kind": "bar", "x": {"label": group},
            "y": {"label": "数值"}, "categories": names, "series": series, "select": "point"}}
        result["visualEvidence"] = [{"path": "", "index": index, "rowKey": row["key"]}
                                    for index, row in enumerate(rows)]
    return result
