"""Read-only CSV projections over immutable local source revisions."""
import csv
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal, localcontext
import hashlib
import io
import re

from .batch_identity import pair
from .errors import UserError

TITLE = "CSV 工作台"
SUPPORTED = {".csv", ".pdf"}
ACCEPTS_APPEND = True
ACTION_LABELS = {"csv_view": "应用 CSV 筛选和汇总"}
MAX_ROWS = 5000
VISIBLE_ROWS = 80
EVIDENCE_PER_ROW = 20
_CHART_PRECISION_NOTE = "\n图表无法保留这些数值的精度；请查看下方明细和原始依据。"
_FIELDS = ("group", "value", "subtract", "target", "filter", "equals", "bucket", "currencyUnit")
_COLUMN_FIELDS = _FIELDS[:5]
_CURRENCY = re.compile(r"[(（](万元|元)[)）]$")
_CURRENCY_SCALE = {"元": Decimal(1), "万元": Decimal(10000)}
# Only recognized unit suffixes count: parentheses can also contain ordinary
# qualifiers such as （实际） and （计划）. Aliases use the same scale; different
# scales are not automatically converted (except the established currency path).
_UNIT_SUFFIX = re.compile(r"(?:\(([^()]+)\)|（([^（）]+)）)$")
_UNIT_ALIASES = {
    alias: group[0]
    for group in (
        ("千克", "公斤", "kg"), ("克", "g"), ("毫克", "mg"), ("吨", "t"),
        ("米", "m"), ("厘米", "cm"), ("毫米", "mm"), ("千米", "公里", "km"),
        ("平方米", "平米", "m²", "m2"), ("立方米", "m³", "m3"),
        ("升", "L", "l"), ("毫升", "mL", "ml"),
        ("瓦", "W"), ("千瓦", "kW"), ("兆瓦", "MW"),
        ("千瓦时", "度电", "kWh"), ("兆瓦时", "MWh"),
        ("秒", "s"), ("分钟", "min"), ("小时", "h"), ("天", "d"),
        ("%", "％", "百分比"), ("百分点", "pp"),
        ("元",), ("万元",), ("亿元",), ("美元", "USD"), ("欧元", "EUR"),
    )
    for alias in group
}
_INTERVALS = {"5", "10", "15", "30", "60"}
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
# fromisoformat normalizes invalid offsets such as +00:99 into +01:39.
# Validate the offset before interpreting timestamps or assigning UTC windows.
_TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,6})?)?"
    r"(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])", re.ASCII,
)
_DECIMAL = re.compile(r"[+-]?(?:[0-9]{1,14}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})", re.ASCII)
_GROUPED_DECIMAL = re.compile(r"[+-]?[0-9]{1,3}(?:,[0-9]{3}){1,4}(?:\.[0-9]{1,6})?", re.ASCII)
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
        header = [item.strip() for item in next((row for row in reader if row), [])]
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
    tables = [item for item in batch if item[1] == ".csv"]
    companions = [item for item in batch if item[1] == ".pdf"]
    if len(tables) != 1 or len(tables) + len(companions) != len(batch):
        raise UserError("CSV 工作台一次需要一份 CSV，可同批附上相关 PDF。")
    if len({item[0].casefold() for item in companions}) != len(companions):
        raise UserError("本批有同名 PDF。请仅附上该项目要关联的文件，或先把文件名区分开。")
    header, _rows = _read(tables[0][2])
    if selection:
        _options(selection, header)
    return tables + companions


def active_sources(sources):
    """The most recent table starts a version's explicit source batch."""
    start = next(i for i in range(len(sources) - 1, -1, -1) if sources[i]["suffix"] == ".csv")
    return sources[start:]


def _options(args, header):
    if set(args) - {*_FIELDS, "_kind"} or any(not isinstance(value, str) for value in args.values()):
        raise UserError("CSV 筛选或汇总参数无效。")
    result = {key: args.get(key, "") for key in _FIELDS}
    if any(result[k] and result[k] not in header for k in _COLUMN_FIELDS):
        raise UserError("当前 CSV 没有所选列。保留原工作台，请核对新表头或先清除该列的设置。")
    if len(result["equals"]) > 180 or (not result["filter"] and result["equals"]):
        raise UserError("请先选筛选列，筛选值最多 180 字，可留空以匹配空白单元格。")
    if not result["value"] and (result["group"] or result["subtract"] or result["target"]):
        raise UserError("请先选择要汇总的数值列。")
    if result["bucket"] and (result["bucket"] not in _INTERVALS or not result["group"] or not result["value"]
                             or result["subtract"] or result["target"]):
        raise UserError("定时分组需选择时间列和数值列，不与逐行扣减或目标对照混用。")
    amounts = [result[key] for key in ("value", "subtract", "target") if result[key]]
    currency_columns = [col for col in amounts if _CURRENCY.search(col)]
    if ((currency_columns and len(currency_columns) != len(amounts))
            or (result["currencyUnit"] and (result["currencyUnit"] not in _CURRENCY_SCALE or not currency_columns))):
        raise UserError("金额换算只用于明确标为（元）或（万元）的金额列；不能混用未知单位。")
    if len(amounts) > 1 and not currency_columns:
        declared = {}
        for column in amounts:
            match = _UNIT_SUFFIX.search(column)
            if match is not None and (unit := _UNIT_ALIASES.get((match[1] or match[2]).strip())):
                declared[column] = unit
        if len(set(declared.values())) > 1:
            columns = "、".join(f"「{column}」" for column in declared)
            raise UserError(f"{columns}的单位不同。请先统一单位，再扣减或对照。")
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
        next_selection.update(bucket="", currencyUnit="")
    else:
        return None
    return _options(next_selection, state.get("csv", {}).get("columns", []))



def exact_value_followup(text, previous, sources, read):
    """Use an unambiguous value in checked local data, not a hard-coded list of regions."""
    match = re.fullmatch(r"(?:请\s*)?(?:只(?:看|保留|展示)|仅(?:看|保留|展示)|限定为)\s*(.{1,120}?)\s*[。！!]?", text.strip())
    if not match:
        return None
    value = match[1].strip().strip("「」“”")
    if not value or any(char in value for char in "，,；;？?"):
        return None
    headers, rows = _read(read(active_sources(sources)[0]["resource"]))
    indices = {index for _, cells in rows for index, cell in enumerate(cells) if cell == value}
    if len(indices) != 1:
        return None
    selection = {k: previous.get(k, "") for k in _FIELDS}
    selection.update(filter=headers[indices.pop()], equals=value)
    return _options(selection, headers)


def _format(value):
    if value == 0:
        return "0"
    raw = format(value, "f")
    return raw.rstrip("0").rstrip(".") if "." in raw else raw


def _chart_values(values):
    # The browser draws double-precision numbers, while the workbench table
    # retains exact decimal strings. Do not silently round chart values on handoff.
    result = []
    for value in values:
        plotted = None if value is None else float(value)
        if plotted is not None and Decimal(str(plotted)) != value:
            return None
        result.append(plotted)
    return result


def _number(value, column, line):
    value = value.strip()
    if not value:
        return None
    # Values pasted from reports can use the mathematical minus. Normalize
    # only the leading sign for arithmetic; original cells remain unchanged.
    if value.startswith("−"):
        value = "-" + value[1:]
    if _GROUPED_DECIMAL.fullmatch(value):
        value = value.replace(",", "")
    if not _DECIMAL.fullmatch(value):
        raise UserError(f"第 {line} 行「{column}」不是受支持的十进制数；本次未生成汇总。")
    return Decimal(value)


def _currency_unit(options):
    if options["currencyUnit"]:
        return options["currencyUnit"]
    source = _CURRENCY.search(options["value"])
    return source[1] if source else ""


def _amount(raw, column, line, unit):
    value = _number(raw, column, line)
    if value is None or not unit:
        return value
    source = _CURRENCY.search(column)[1]
    return value * _CURRENCY_SCALE[source] / _CURRENCY_SCALE[unit]


def _amount_label(column, unit):
    return _CURRENCY.sub(f"（{unit}）", column) if unit else column


def _trim(value, limit=180):
    return value if len(value) <= limit else value[:limit - 1] + "…"


def _group_labels(categories, blank_label):
    """Disambiguate visually colliding elisions without changing source keys."""
    limit, tail = 60, 12
    labels = {category: _trim(category, limit) if category else blank_label for category in categories}
    collisions = Counter(labels.values())
    used = set(labels.values())
    for category, label in labels.items():
        if len(category) <= limit or collisions[label] < 2:
            continue
        suffix = ""
        index = 1
        while True:
            prefix = limit - tail - len(suffix) - 1
            candidate = f"{category[:prefix]}…{category[-tail:]}{suffix}"
            if candidate not in used:
                break
            suffix = f"（{index}）"
            index += 1
        used.add(candidate)
        labels[category] = candidate
    return labels


# Coordinates have at most three significant integer digits after the
# Decimal range check, so GPS fractions can retain up to twelve places.
_COORDINATE = re.compile(r"[+-]?(?:[0-9]{1,14}(?:\.[0-9]{1,12})?|\.[0-9]{1,12})", re.ASCII)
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
        if (not _COORDINATE.fullmatch(x) or not _COORDINATE.fullmatch(y)
                or abs(Decimal(x)) > 180 or abs(Decimal(y)) > 90):
            unlocated.append({"rowKey": key, "label": label, "reason": "invalid"})
            continue
        points.append({"rowKey": key, "label": label, "longitude": float(x), "latitude": float(y)})
    return {"points": points, "unlocated": unlocated}


def _calculation_evidence(records, evidence):
    """Show contributing rows before context-only rows, covering both totals."""
    usable = [record for record in records if record[2] or record[3]]
    selected = (usable or records)[:EVIDENCE_PER_ROW]
    # A sparse target or actual measure can fall outside the evidence limit.
    # Keep one contributor for each reported metric whenever possible.
    for field in (2, 3):
        if selected and not any(record[field] for record in selected):
            witness = next((record for record in usable if record[field]), None)
            if witness is not None:
                selected[-1] = witness
    return [evidence(line, cells) for line, cells, _, _ in sorted(selected, key=lambda row: row[0])]


def complete_group_snapshot(snapshot):
    """Only compare a complete group result, including a full-size untruncated page."""
    displayed = len(snapshot["rows"])
    total = snapshot.get("state", {}).get("csv", {}).get("groupCount")
    # Older versions did not record a count. A smaller page remains safe;
    # a full legacy page may still have excluded additional groups.
    return displayed < VISIBLE_ROWS if total is None else total == displayed


def _time_buckets(filtered, indices, options, fields, summary, evidence):
    minutes = int(options["bucket"])
    time_col, measure = options["group"], options["value"]
    currency = _currency_unit(options)
    windows = defaultdict(lambda: {"sum": Decimal(0), "count": 0, "sources": []})
    width = timedelta(minutes=minutes)
    earliest = latest = None
    try:
        for line, cells in filtered:
            raw = cells[indices[time_col]].strip()
            try:
                if not _TIMESTAMP.fullmatch(raw):
                    raise ValueError
                time = datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(timezone.utc)
                start = ((time - _EPOCH) // width) * width + _EPOCH
            except (ValueError, OverflowError) as exc:
                raise UserError(f"第 {line} 行「{time_col}」需要带时区的 ISO 8601 时间，例如 2026-01-01T08:00:00+08:00。") from exc
            earliest = time if earliest is None else min(earliest, time)
            latest = time if latest is None else max(latest, time)
            entry = windows[start]
            value = _amount(cells[indices[measure]], measure, line, currency)
            if value is not None:
                entry["sum"] += value
                entry["count"] += 1
            entry["sources"].append((line, cells, value is not None, False))
    except UserError as exc:
        return {"status": "failed", "columns": [], "rows": [], "state": fields, "summary": str(exc)}

    fields["csv"]["groupCount"] = len(windows)
    decimals = 6
    if currency:
        source_unit = _CURRENCY.search(measure)[1]
        decimals += max(0, _CURRENCY_SCALE[currency].adjusted() - _CURRENCY_SCALE[source_unit].adjusted())
    quantum = Decimal(1).scaleb(-decimals)

    rows, labels, averages = [], [], []
    for start, entry in sorted(windows.items())[:VISIBLE_ROWS]:
        label = start.isoformat(timespec="minutes").replace("T", " ").replace("+00:00", "Z")
        average = entry["sum"] / entry["count"] if entry["count"] else None
        value = average.quantize(quantum) if average is not None else None
        # Window division can add decimal places beyond even the scaled input.
        # Keep a small signed observation distinct from a true measured zero.
        if average and not value:
            value = average.quantize(Decimal(1).scaleb(average.adjusted() - 1))
        labels.append(label)
        averages.append(value)
        rows.append({"key": hashlib.sha256(label.encode()).hexdigest(),
                     "values": {"group": label, "value": _format(value) if value is not None else "—",
                                "count": str(entry["count"])},
                     "evidence": _calculation_evidence(entry["sources"], evidence)})
    label_measure = _amount_label(measure, currency)
    summary += f"\n每 {minutes} 分钟 · {len(windows)} 个窗口 · 按 UTC 窗口起点分组，计算「{label_measure}」平均值。"
    summary += "\n无样本的窗口不填补；空数值不作为零。"
    if len(windows) > len(rows):
        summary += f" 仅显示前 {len(rows)} 个窗口。"
    if any(len(entry["sources"]) > EVIDENCE_PER_ROW for entry in windows.values()):
        summary += f" 每组最多展示 {EVIDENCE_PER_ROW} 条依据，优先展示参与计算的原始行；完整内容见原始 CSV。"
    result = {"state": fields, "rows": rows, "summary": summary,
              "columns": [{"key": k, "label": v} for k, v in
                          [("group", "窗口起点（UTC）"), ("value", f"{label_measure}平均值"), ("count", "样本数")]]}
    if earliest is not None and latest is not None:
        result["timeCoverage"] = {
            "column": time_col,
            "start": earliest.isoformat().replace("+00:00", "Z"),
            "end": latest.isoformat().replace("+00:00", "Z"),
            "bucketMinutes": minutes,
        }
    if 2 <= len(rows) <= 24 and any(value is not None for value in averages):
        values = _chart_values(averages)
        if values is None:
            result["summary"] += _CHART_PRECISION_NOTE
            return result
        # Bars do not imply a continuous value across intervals with no observations.
        result["visual"] = {"type": "panel", "title": "分时均值", "layout": {
            "type": "chart", "kind": "bar", "title": "分时均值", "x": {"label": "窗口起点（UTC）"},
            "y": {"label": _trim(_CURRENCY.sub("", measure) if currency else measure, 24),
                  **({"unit": currency} if currency else {})}, "categories": labels,
            "series": [{"label": "平均值", "values": values}], "select": "point"}}
        result["visualEvidence"] = [{"path": "", "index": i, "rowKey": row["key"]} for i, row in enumerate(rows)]
    return result


def project(sources, selection, read):
    source, *companions = active_sources(sources)
    resource = source["resource"]
    pdf_by_name = {item["resource"]["name"]: item for item in companions}
    headers, input_rows = _read(read(resource))
    fields = {"csv": {"columns": headers}}
    options = _options(selection, headers)
    indices = {name: i for i, name in enumerate(headers)}
    group, measure, subtract, target, filter_col, equal = (options[k] for k in _FIELDS[:6])
    filtered = [(line, values) for line, values in input_rows
                if not filter_col or values[indices[filter_col]] == equal]

    if {"project_id", "batch_id"} <= indices.keys():
        refs = dict.fromkeys(ref for _, values in filtered if
                            (ref := pair(values[indices["project_id"]], values[indices["batch_id"]])))
        if refs:
            fields["batchRefs"] = list(refs)

    def evidence(line, cells, priority=()):
        # Give every selected field room before showing supplementary columns.
        # With at most five bounded headers this leaves enough for each exact
        # numeric input, even on a wide row full of long comments.
        maximum = 520
        share = (maximum - 3 * (len(priority) - 1)) // len(priority) if priority else maximum
        bits = [f"{key}：{_trim(cells[indices[key]], min(72, share - len(key) - 1))}" for key in priority]
        bits.extend(f"{key}：{_trim(cells[indices[key]], 72)}" for key in headers if key not in priority)
        return {"label": resource["name"], "locator": f"CSV 第 {line} 行",
                "resource": resource, "sha256": source["sha256"], "excerpt": _trim(" · ".join(bits), maximum)}

    calculation_columns = tuple(dict.fromkeys(key for key in (group, measure, subtract, target, filter_col) if key))

    def computed_evidence(line, cells):
        return evidence(line, cells, calculation_columns)

    binding_names = [name for name in headers if name.casefold() in {"关联材料", "material_file"}]
    material_column = indices[binding_names[0]] if len(binding_names) == 1 else None
    page_names = [name for name in headers if name.casefold() in {"材料页码", "material_page"}]
    material_page = indices[page_names[0]] if len(page_names) == 1 else None

    def raw_evidence(line, cells):
        result = [evidence(line, cells)]
        if material_column is not None:
            attachment = pdf_by_name.get(cells[material_column].strip())
            if attachment:
                ref = attachment["resource"]
                link = {"label": ref["name"], "locator": "同批上传的关联材料",
                        "resource": ref, "sha256": attachment["sha256"]}
                if material_page is not None:
                    page = cells[material_page].strip()
                    if re.fullmatch(r"(?:[1-9][0-9]{0,3}|10000)", page):
                        link.update(page=int(page), locator=f"同批上传的关联材料 · 第 {page} 页")
                result.append(link)
        return result

    base_summary = f"{resource['name']} · {len(filtered)} / {len(input_rows)} 行"
    if filter_col:
        base_summary += f" · {filter_col} = {equal or '（空白）'}"
    if not filtered:
        base_summary += "\n没有匹配的记录。"
    if not measure:
        cols = [{"key": f"c{i}", "label": label} for i, label in enumerate(headers)]
        rows = [{"key": f"line_{line}", "values": {f"c{i}": _trim(value) or "—" for i, value in enumerate(values)},
                 "evidence": raw_evidence(line, values)} for line, values in filtered[:VISIBLE_ROWS]]
        result = base_summary + ("\n原始视图，尚未汇总。" if filtered else "")
        if len(filtered) > len(rows):
            result += f" 界面显示前 {len(rows)} 行，完整内容见原始 CSV。"
        geo = _geo_rows(headers, filtered[:VISIBLE_ROWS]) if not measure and rows else None
        return {"columns": cols, "rows": rows, "summary": result, "state": fields,
                **({"geography": geo} if geo is not None else {})}

    if options["bucket"]:
        return _time_buckets(filtered, indices, options, fields, base_summary, computed_evidence)

    currency = _currency_unit(options)
    buckets = defaultdict(lambda: {"amount": Decimal(0), "plan": Decimal(0), "count": 0, "plans": 0, "rows": []})
    try:
        for line, cells in filtered:
            category = cells[indices[group]] if group else ""
            b = buckets[category]
            actual = _amount(cells[indices[measure]], measure, line, currency)
            offset = _amount(cells[indices[subtract]], subtract, line, currency) if subtract else Decimal(0)
            planned = _amount(cells[indices[target]], target, line, currency) if target else None
            # A blank operand is unknown, never an implicit zero.
            contributes = actual is not None and offset is not None
            if contributes:
                b["amount"] += actual - offset
                b["count"] += 1
            if planned is not None:
                b["plan"] += planned
                b["plans"] += 1
            b["rows"].append((line, cells, contributes, planned is not None))
    except UserError as exc:
        return {"status": "failed", "columns": [], "rows": [], "state": fields, "summary": str(exc)}
    displayed_measure, displayed_subtract, displayed_target = (
        _amount_label(label, currency) for label in (measure, subtract, target))
    metric = f"{displayed_measure} − {displayed_subtract}" if subtract else displayed_measure
    total = sum((b["amount"] for b in buckets.values()), Decimal(0))
    total_target = sum((b["plan"] for b in buckets.values()), Decimal(0))
    inputs = sum(b["count"] for b in buckets.values())
    target_inputs = sum(b["plans"] for b in buckets.values())
    fields["csv"]["groupCount"] = len(buckets)
    blank_label = "（空白）"
    if group and "" in buckets and blank_label in buckets:
        # A fixed missing-value label can also be a legitimate CSV value.
        # Keep the literal group untouched and choose one name for the table
        # and chart from outside the current set of source categories.
        blank_label = "（空白单元格）"
        index = 2
        while blank_label in buckets:
            blank_label = f"（空白单元格 {index}）"
            index += 1
    rows = []
    visible = list(buckets.items())[:VISIBLE_ROWS]
    labels = _group_labels([category for category, _ in visible], blank_label) if group else {}
    for category, b in visible:
        label = labels.get(category, "全部")
        row = {"group": label, "value": _format(b["amount"]) if b["count"] else "—",
               "count": str(b["count"])}
        if target:
            row["target"] = _format(b["plan"]) if b["plans"] else "—"
        rows.append({"key": hashlib.sha256(category.encode()).hexdigest(), "values": row,
                     "evidence": _calculation_evidence(b["rows"], computed_evidence)})
    summary = f"{base_summary}\n{metric}合计：{_format(total) if inputs else '—'}"
    if target:
        summary += f" · {displayed_target}合计：{_format(total_target) if target_inputs else '—'}"
        if inputs == len(filtered) == target_inputs and total_target != 0:
            # A small but valid target after currency conversion can produce a
            # percentage wider than the default Decimal context allows.
            # This covers the bounded CSV inputs and retains two-decimal percentage rounding.
            with localcontext() as context:
                context.prec = 80
                ratio = (total * 100 / total_target).quantize(Decimal("0.01"))
            summary += f" · 比值：{_format(ratio)}%"
        elif filtered and target_inputs == len(filtered) and total_target == 0:
            summary += "\n对照合计为零，不计算比值。"
    if inputs < len(filtered) or (target and target_inputs < len(filtered)):
        summary += "\n缺失值不计入各自的合计；有缺值时不计算比值。"
    if len(buckets) > len(rows):
        summary += f"\n界面列出前 {len(rows)} 组；合计按全部匹配行。"
    if any(len(b["rows"]) > EVIDENCE_PER_ROW for b in buckets.values()):
        summary += f"\n每组最多展示 {EVIDENCE_PER_ROW} 条依据，优先展示参与计算的原始行；完整内容见原始 CSV。"
    result = {"columns": [{"key": k, "label": v} for k, v in
                          [("group", group or "范围"), ("value", _trim(metric, 100)),
                           *((("target", displayed_target),) if target else ()), ("count", "参与计算行数")]],
              "rows": rows, "summary": summary, "state": fields}
    names = [category or blank_label for category in buckets]
    if (group and 2 <= len(buckets) <= 24 and (inputs or target_inputs) and len(names) == len(set(names))
            and all(len(name) <= 40 for name in names)):
        totals = _chart_values(b["amount"] if b["count"] else None for b in buckets.values())
        targets = (_chart_values(b["plan"] if b["plans"] else None for b in buckets.values())
                   if target else [])
        if totals is None or targets is None:
            result["summary"] += _CHART_PRECISION_NOTE
            return result

        def chart_label(column):
            return _CURRENCY.sub("", column) if currency else column

        metric_label = chart_label(measure)
        if subtract:
            metric_label += f" − {chart_label(subtract)}"
        series = [{"label": _trim(f"汇总 · {metric_label}", 60) if target else "汇总",
                   "values": totals}]
        if target:
            series.append({"label": _trim(f"对照 · {chart_label(target)}", 60),
                           "values": targets})
        # When one measured column is plotted, keep its declared header: a
        # label such as 负荷（兆瓦） must not become the unitless “数值”.
        axis_label = metric_label if not target and not subtract else "数值"
        result["visual"] = {"type": "panel", "title": "分组汇总", "layout": {
            "type": "chart", "kind": "bar", "x": {"label": group},
            "y": {"label": axis_label, **({"unit": currency} if currency else {})}, "categories": names, "series": series, "select": "point"}}
        result["visualEvidence"] = [{"path": "", "index": index, "rowKey": row["key"]}
                                    for index, row in enumerate(rows)]
    return result
