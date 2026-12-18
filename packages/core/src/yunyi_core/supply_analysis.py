"""Read-only allocation over explicit, frozen XLSX/CSV/PDF evidence.

Only known schemas participate; an unparseable file is never treated as zero inventory.
The PDF source describes human sign-off (not digital signature verification).
There is no inventory, ordering, or external-action endpoint.
"""

import base64
import binascii
import csv
import hashlib
import io
import json
import re
import stat
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from threading import RLock
from zipfile import BadZipFile, ZipFile

from . import csv_workspace
from .components import normalized_component
from .errors import UserError
from .protocol import validator as _protocol_validator
from .storage import message

_PROTOCOL_DEFS = _protocol_validator.schema["definitions"]
_SNAPSHOT_VALIDATOR = _protocol_validator.evolve(schema={
    "definitions": _PROTOCOL_DEFS, "$ref": "#/definitions/structuredAnalysis",
})
_EVIDENCE_VALIDATOR = _protocol_validator.evolve(schema={
    "definitions": _PROTOCOL_DEFS, "$ref": "#/definitions/structuredEvidence",
})

MAX_FILES = 20
MAX_FILE = 8 * 1024 * 1024
MAX_ROWS = 5000
MAX_TOTAL = 24 * 1024 * 1024
UPLOAD_FILE = 5 * 1024 * 1024
UPLOAD_TOTAL = 12 * 1024 * 1024
MAX_RESULT_ROWS = 500
MAX_ROW_EVIDENCE = 150
MAX_AUDIT = 200
DATE = r"(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{4}年\d{1,2}月\d{1,2}日)"
SUPPORTED = {".xlsx", ".csv", ".pdf"}
COLS = (
    ("orderId", "订单"), ("sku", "物料"), ("required", "需求"),
    ("allocated", "可分配"), ("shortage", "缺口"),
)

SCHEMAS = {
    "订单": ("order_id", "product", "quantity", "priority"),
    "BOM": ("product", "sku", "quantity_per"),
    "库存": ("lot_id", "sku", "on_hand", "locked"),
    "在途采购": ("purchase_id", "sku", "quantity", "eta", "status"),
}
APPROVAL = ("approval_id", "sku", "substitute", "status", "signed_by")


def _clean(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        value = value.date()
    return str(value).strip()


def _date(value):
    try:
        if not re.fullmatch(DATE, _clean(value)):
            raise ValueError()
        y, m, d = re.findall(r"\d+", _clean(value))
        return date(int(y), int(m), int(d)).isoformat()
    except ValueError as exc:
        raise UserError("日期无效，请使用 YYYY-MM-DD。") from exc


def _number(value):
    if type(value) is bool or not re.fullmatch(r"\d{1,12}", _clean(value)):
        raise UserError("数量与优先级必须是非负整数。")
    return int(value)


def _identifier(value):
    value = _clean(value)
    if not value or len(value) > 120 or any(ord(c) < 32 for c in value):
        raise UserError("来源记录缺少有效的编号。")
    return value


def _ref(meta):
    return {k: meta[k] for k in ("id", "version", "kind", "name")}


def _evidence(source, locator, excerpt=None, page=None):
    result = {"label": source["resource"]["name"], "locator": locator,
              "resource": source["resource"], "sha256": source["sha256"]}
    if excerpt:
        result["excerpt"] = excerpt
    if page is not None:
        result["page"] = page
    return result


def _table(source, sheet, iterator):
    iterator = iter(iterator)
    head = next(iterator, None)
    if not head:
        return None
    headers = [_clean(x).casefold() for x in head]
    while headers and not headers[-1]:
        headers.pop()
    header_fields = set(headers)
    roles = [key for key, fields in SCHEMAS.items() if header_fields.issuperset(fields)]
    if not roles:
        return None
    if len(headers) > 80 or len(header_fields) != len(headers):
        raise UserError("表头字段重复或过多。")
    if len(roles) > 1:
        filename = source["resource"]["name"]
        where = f"{filename} · {sheet}" if sheet else filename
        raise UserError(f"来源表「{where}」同时匹配{'、'.join(roles)}。请将不同业务数据拆成单独的表。")
    role, = roles
    fields = SCHEMAS[role]
    indices = {key: headers.index(key) for key in fields}
    rows = []
    previous_line = getattr(iterator, "line_num", 1)
    for index, row in enumerate(iterator, 2):
        # A quoted CSV record can occupy several physical lines. The read
        # limit counts records, while evidence points to the record's start.
        source_line = previous_line + 1
        previous_line = getattr(iterator, "line_num", index)
        if index > MAX_ROWS + 1:
            raise UserError("单张表超出 5000 条来源记录。")
        if not any(_clean(x) for x in row):
            continue
        if any(offset >= len(row) for offset in indices.values()):
            raise UserError("来源表存在不完整的记录。")
        rows.append(({key: row[offset] for key, offset in indices.items()},
                     _evidence(source, f"{sheet} · 第 {source_line} 行" if sheet else f"第 {source_line} 行")))
    return role, rows


def _source_rows(source, data):
    kind = source["suffix"]
    try:
        if kind == ".csv":
            value = _table(source, "", csv.reader(io.StringIO(data.decode("utf-8-sig")), strict=True))
            return [value] if value else []
        if kind == ".xlsx":
            from openpyxl import load_workbook

            with ZipFile(io.BytesIO(data)) as archive:
                entries = archive.infolist()
                if len(entries) > 256 or sum(x.file_size for x in entries) > 32 * 1024 * 1024:
                    raise UserError("工作簿解包范围过大。")
            workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
            try:
                if len(workbook.worksheets) > 16:
                    raise UserError("工作簿的工作表数量过多。")
                result = []
                hidden = False
                for sheet in workbook.worksheets:
                    # Use the same visible worksheets that can be audited in
                    # the original-workbook preview. Archived tabs are not input.
                    if sheet.sheet_state != "visible":
                        hidden = True
                        continue
                    if (sheet.max_column or 0) > 80 or (sheet.max_row or 0) > MAX_ROWS + 1:
                        raise UserError("工作表范围过大。")
                    value = _table(source, sheet.title, sheet.iter_rows(values_only=True, max_col=80))
                    if value:
                        result.append(value)
                if not result and hidden:
                    raise UserError(f"「{source['resource']['name']}」没有可用的可见业务工作表。"
                                    "如需使用隐藏表，请先取消隐藏再提交。")
                return result
            finally:
                workbook.close()
        if kind == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted or len(reader.pages) > 32:
                raise UserError("审批 PDF 不得加密或超过 32 页。")
            approvals = []
            for number, page in enumerate(reader.pages, 1):
                pdf_text = page.extract_text() or ""
                # Approval evidence is a named record in the document body. A
                # filename, title, or an instruction in free text grants nothing.
                for record in re.split(r"(?im)(?=^\s*approval_id\s*:)", pdf_text):
                    parsed = defaultdict(list)
                    for key, value in re.findall(r"(?m)^\s*([a-z_]+)\s*:\s*([^\n\r]+)", record):
                        parsed[key].append(value.strip())
                    if any(len(parsed[k]) != 1 for k in APPROVAL if k != "signed_by") or len(parsed["signed_by"]) > 1:
                        continue
                    approvals.append(({k: parsed[k][0] if parsed[k] else "" for k in APPROVAL},
                                      _evidence(source, f"第 {number} 页", page=number)))
            return [("替代审批", approvals)] if approvals else []
    except UserError:
        raise
    except (BadZipFile, ValueError, RuntimeError, OSError, UnicodeError, csv.Error, KeyError) as exc:
        raise UserError("来源的格式无效或无法读取。") from exc
    return []


def _unique(records, identity, signature, audit):
    seen = {}
    result = []
    for row, evidence in records:
        key, semantics = identity(row), signature(row)
        if key in seen:
            if semantics != seen[key]:
                raise UserError(f"同一业务编号存在冲突记录：{key}。请修正来源后重新分析。")
            audit.append({**evidence, "excerpt": f"{key}：重复记录未计入"})
            continue
        seen[key] = semantics
        result.append((key, semantics, evidence))
    return result


def _calculate(sources, selection, read):
    tables = defaultdict(list)
    for source in sources:
        data = read(source["resource"])
        formats = _source_rows(source, data)
        if not formats:
            raise UserError(f"无法识别来源数据结构：{source['resource']['name']}。")
        for role, rows in formats:
            tables[role].extend(rows)
    if missing := set(SCHEMAS).difference(tables):
        raise UserError("缺少数据： " + "、".join(sorted(missing)) + "。")
    audit = []
    orders = _unique(tables["订单"], lambda r: _identifier(r["order_id"]),
                     lambda r: (_identifier(r["product"]), _number(r["quantity"]), _number(r["priority"])), audit)
    bom = _unique(tables["BOM"], lambda r: (_identifier(r["product"]), _identifier(r["sku"])),
                  lambda r: _number(r["quantity_per"]), audit)
    inventory = _unique(tables["库存"], lambda r: _identifier(r["lot_id"]),
                        lambda r: (_identifier(r["sku"]), _number(r["on_hand"]), _number(r["locked"])), audit)
    inbound = _unique(tables["在途采购"], lambda r: _identifier(r["purchase_id"]),
                      lambda r: (_identifier(r["sku"]), _number(r["quantity"]), _date(r["eta"]),
                                 _clean(r["status"]).casefold()), audit)

    pools = defaultdict(list)
    for key, (sku, on_hand, locked), evidence in sorted(inventory, key=lambda x: x[0]):
        if locked > on_hand:
            raise UserError(f"库存批次 {key} 的锁定量大于账面量。")
        pools[sku].append([on_hand - locked, {**evidence, "excerpt": f"库存 {key}：{on_hand}，锁定 {locked}"}])
        if locked:
            audit.append({**evidence, "excerpt": f"库存 {key}：排除锁定量 {locked}"})
    override = selection["inboundOverrides"]
    if unknown := set(override).difference(key for key, _, _ in inbound):
        raise UserError("找不到在途单号：" + "、".join(sorted(unknown)) + "。")
    for key, (sku, qty, eta, status), evidence in sorted(inbound, key=lambda x: (override.get(x[0], x[1][2]), x[0])):
        eta = override.get(key, eta)
        if status not in {"confirmed", "已确认"} or eta > selection["deadline"]:
            audit.append({**evidence, "excerpt": f"在途 {key}：排除 {qty}（{eta}，未确认或超出截止日）"})
            continue
        pools[sku].append([qty, {**evidence, "excerpt": f"已确认在途 {key}：{qty}，预计 {eta}"}])

    approved = defaultdict(dict)
    approved_ids = {}
    # Draft and signed documents may share an approval ID. Keep independent
    # provenance; only affirmative records with recorded sign-off may enter.
    for row, evidence in tables["替代审批"]:
        key, sku, alternate = (_identifier(row[k]) for k in ("approval_id", "sku", "substitute"))
        signed = _clean(row["signed_by"]).casefold() not in {"", "-", "none", "n/a", "unsigned", "无", "待签"}
        if (not selection["includeSubstitutes"] or not signed or alternate == sku
                or _clean(row["status"]).casefold() not in {"approved", "已批准"}):
            audit.append({**evidence, "excerpt": f"{key}：排除替代 {alternate} → {sku}（规则禁用或无有效人工签批）"})
            continue
        if key in approved_ids:
            if approved_ids[key] != (sku, alternate):
                raise UserError(f"有效签批单号 {key} 有互相冲突的物料，不能确认替代资格。")
            audit.append({**evidence, "excerpt": f"{key}：重复签批记录未计入"})
            continue
        approved_ids[key] = (sku, alternate)
        approved[sku].setdefault(alternate, {**evidence, "excerpt": f"{key}：书面签批 {alternate} → {sku}（1:1）"})

    products = defaultdict(list)
    for (product, sku), qty, evidence in bom:
        products[product].append((sku, qty, evidence))
    if not orders:
        raise UserError("未找到有效订单数据。")

    rows = []
    for order_id, (product, qty, _priority), order_evidence in sorted(orders, key=lambda x: (x[1][2], x[0])):
        if product not in products:
            raise UserError(f"订单 {order_id} 对应产品缺少 BOM。")
        for sku, per, bom_evidence in sorted(products[product], key=lambda x: x[0]):
            if len(rows) >= MAX_RESULT_ROWS:
                raise UserError("订单物料超出 500 行，请缩小本次分析范围。")
            need = qty * per
            if need > (1 << 53) - 1:
                raise UserError("订单物料的总需求超过整数精度范围。")
            remaining = need
            row_evidence = [{**order_evidence, "excerpt": f"订单 {order_id}：{qty} 件"},
                            {**bom_evidence, "excerpt": f"BOM：每件 {per} × {sku}"}]
            for material in [sku, *sorted(approved[sku])]:
                for pool in pools[material]:
                    used = min(remaining, pool[0])
                    if not used:
                        continue
                    pool[0] -= used
                    remaining -= used
                    if material != sku and approved[sku][material] not in row_evidence:
                        row_evidence.append(approved[sku][material])
                    row_evidence.append({**pool[1], "excerpt": f"{pool[1]['excerpt']}；本行占用 {used}"})
                if remaining == 0:
                    break
            if len(row_evidence) > MAX_ROW_EVIDENCE:
                raise UserError("单行物料的分配依据超出 150 条，请缩小本次分析范围。")
            identity = hashlib.sha256(_json([order_id, sku]).encode("utf-8")).hexdigest()
            rows.append({"key": identity,
                         "values": {"orderId": order_id, "sku": sku, "required": need,
                                    "allocated": need - remaining, "shortage": remaining},
                         "evidence": row_evidence})
    return rows, audit


def _paths(text):
    quoted = re.findall(r'[`"“「]((?:[A-Za-z]:[\\/]|/)[^`"”」\n]+)[`"”」]', text)
    if quoted:
        return [Path(x.strip()) for x in quoted]
    return [Path(x) for x in re.findall(
        r'(?:[A-Za-z]:[\\/]|(?<!\w)/)[^\s,，。；;`"”」]+', text)]


def _files(text, supported=SUPPORTED):
    paths = _paths(text)
    if not paths:
        raise UserError("请在问题中给出订单、BOM、库存、在途和审批文件的绝对路径，或它们所在的目录。")
    files = []
    try:
        for path in paths:
            if not path.is_absolute() or path.anchor.startswith(("//", "\\")):
                raise UserError("请给出本机来源的绝对路径；网络位置可通过选取文件传入。")
            if path.is_symlink():
                raise UserError("不读取符号链接；请指定实际来源。")
            if path.is_dir():
                # Only the explicitly named directory, never follow links or
                # discover adjacent directories. Name nested inputs explicitly.
                for i, item in enumerate(path.iterdir()):
                    if i >= 256:
                        raise UserError("目录条目过多，请直接指定来源文件。")
                    if item.suffix.lower() in supported and not item.name.startswith(("~$", ".")):
                        files.append(item)
            else:
                files.append(path)
        unique = {}
        for path in files:
            if path.suffix.lower() not in supported or path.is_symlink():
                raise UserError("请选择此项分析支持的实际来源文件。")
            if not stat.S_ISREG(path.stat().st_mode):
                raise UserError("只支持读取普通文件。")
            unique[path.resolve(strict=True)] = path
        if not 1 <= len(unique) <= MAX_FILES:
            raise UserError("请指定 1 至 20 个分析来源文件。")
        snapshots = []
        total = 0
        for path in sorted(unique, key=str):
            with path.open("rb") as source:
                raw = source.read(MAX_FILE + 1)
            total += len(raw)
            if not raw or len(raw) > MAX_FILE or total > MAX_TOTAL:
                raise UserError("分析来源须非空，单个最多 8 MB，总计最多 24 MB。")
            snapshots.append((path.name, path.suffix.lower(), raw))
        return snapshots
    except (OSError, ValueError) as exc:
        raise UserError("无法读取指定的来源。请确认路径存在且在运行云仪的电脑上可读。") from exc


def _uploaded_files(items, supported=SUPPORTED):
    if not isinstance(items, list) or not 1 <= len(items) <= 12:
        raise UserError("每次可添加 1 至 12 个分析来源。")
    snapshots = []
    total = 0
    for item in items:
        if not isinstance(item, dict) or set(item) != {"name", "content_base64"}:
            raise UserError("上传来源格式无效。")
        name, body = item["name"], item["content_base64"]
        if (not isinstance(name, str) or not 1 <= len(name) <= 160
                or any(ch in name for ch in "/\\:") or any(ord(ch) < 32 for ch in name)):
            raise UserError("上传来源名称无效。")
        kind = Path(name).suffix.lower()
        if kind not in supported:
            raise UserError("此项分析不支持该文件格式。")
        if not isinstance(body, str) or not 1 <= len(body) <= 4 * ((UPLOAD_FILE + 2) // 3):
            raise UserError("单个上传来源须非空且不超过 5 MB。")
        try:
            raw = base64.b64decode(body, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise UserError("上传来源编码无效。") from exc
        total += len(raw)
        if not raw or len(raw) > UPLOAD_FILE or total > UPLOAD_TOTAL:
            raise UserError("单个上传来源最多 5 MB，总计最多 12 MB。")
        snapshots.append((name, kind, raw))
    return snapshots


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def _visual_evidence(layout, rows, bindings):
    """Resolve static categorical points to declared evidence rows, never external URLs."""
    if not isinstance(bindings, list) or len(bindings) > 80:
        return []
    has_evidence = {r["key"] for r in rows if r.get("evidence")}
    accepted = {}
    for entry in bindings:
        if not isinstance(entry, dict) or set(entry) != {"path", "index", "rowKey"}:
            continue
        path, index, key = entry["path"], entry["index"], entry["rowKey"]
        if (not isinstance(path, str) or not re.fullmatch(r"(?:[0-9]{1,2}(?:\.[0-9]{1,2}){0,8})?", path)
                or type(index) is not int or index < 0 or not isinstance(key, str) or key not in has_evidence):
            continue
        node = layout
        for digit in path.split(".") if path else ():
            children = node.get("children", [])
            pos = int(digit)
            if str(pos) != digit or pos >= len(children):
                node = {}
                break
            node = children[pos]
        categories, series = node.get("categories", []), node.get("series", [])
        # A categorical group shares one source binding across its bars, including
        # an optional comparison series. Do not bind points from independent axes.
        shared_bars = (node.get("kind") == "bar" and len(series) > 1 and all(
            isinstance(item.get("values"), list) and len(item["values"]) == len(categories) for item in series))
        if (node.get("type") == "chart" and node.get("select") == "point"
                and node.get("kind") in {"line", "bar", "area", "waterfall"}
                and (len(series) == 1 or shared_bars) and index < len(categories)):
            accepted.setdefault((path, index), set()).add(key)
    return [{"path": path, "index": index, "rowKey": next(iter(keys))}
            for (path, index), keys in accepted.items() if len(keys) == 1]


class SupplyAnalyses:
    """Versioned structured results with one registered calculation per workspace."""

    def __init__(self, store, resources, trust, emit, domains=None):
        self.store, self.resources, self.trust, self.emit = store, resources, trust, emit
        self.domains = {"csv": csv_workspace, **(domains or {})}
        self.lock = RLock()
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="yunyi-supply")
        self.closed = False
        with self.store.connect() as db:
            for row in db.execute("""
                    SELECT id, version, request, payload FROM supply_analysis_version
                    WHERE json_extract(payload, '$.status')='loading'
                """).fetchall():
                self._mark_inactive(db, row, json.loads(row["payload"]),
                                    "上次计算未完成。输入「重新计算」可用同一批来源重试。")

    def close(self):
        with self.lock:
            self.closed = True
        self.pool.shutdown(wait=False, cancel_futures=True)

    def snapshot(self, at=None):
        with self.store.connect() as db:
            return [json.loads(row[0]) for row in db.execute("""
                SELECT v.payload FROM supply_analysis a
                JOIN supply_analysis_version v ON a.id=v.id AND v.version=(
                    SELECT max(p.version) FROM supply_analysis_version p
                    WHERE p.id=a.id AND (? IS NULL OR p.request<=?)
                )
                ORDER BY a.id DESC LIMIT 24
            """, (at, at))]

    def get(self, id, version=None):
        if type(id) is not int or (version is not None and type(version) is not int):
            raise UserError("分析编号或版本无效。")
        with self.store.connect() as db:
            row = db.execute("""
                SELECT v.payload FROM supply_analysis a JOIN supply_analysis_version v ON v.id=a.id
                WHERE a.id=? AND v.version=COALESCE(?,a.version)
            """, (id, version)).fetchone()
        if row is None:
            raise UserError("没有找到这项分析或版本。")
        return {"structuredAnalyses": [json.loads(row[0])]}

    def compare(self, id, version):
        """A read-only data delta, never a guess across a changed definition."""
        target = self.get(id, version)["structuredAnalyses"][0]
        if (target["domain"] != "csv" or target["status"] != "complete"
                or not target["selection"].get("group") or not target["selection"].get("value")
                or not target.get("export") or not csv_workspace.complete_group_snapshot(target)):
            return {"comparison": None}
        digest = target["evidence"][0]["sha256"]
        with self.store.connect() as db:
            candidates = db.execute("""
                SELECT payload FROM supply_analysis_version
                WHERE id=? AND version<? AND json_extract(payload,'$.status')='complete'
                ORDER BY version DESC LIMIT 128
            """, (id, version)).fetchall()
        previous = None
        for item in candidates:
            known = json.loads(item["payload"])
            if (known.get("export") and known["selection"] == target["selection"]
                    and known["columns"] == target["columns"]
                    and known["evidence"][0]["sha256"] != digest
                    and csv_workspace.complete_group_snapshot(known)):
                previous = known
                break
        if previous is None:
            return {"comparison": None}

        old, new = ({row["key"]: row["values"] for row in snap["rows"]} for snap in (previous, target))
        changes = []
        unchanged = 0
        for key in dict.fromkeys([*old, *new]):
            left, right = old.get(key), new.get(key)
            before = left["value"] if left else None
            after = right["value"] if right else None
            if before == after:
                unchanged += 1
                continue
            delta = None
            if before not in (None, "—") and after not in (None, "—"):
                difference = Decimal(after) - Decimal(before)
                delta = ("+" if difference > 0 else "") + csv_workspace._format(difference)
            changes.append({"key": key, "label": (right or left)["group"], "before": before,
                            "after": after, "delta": delta})
        return {"comparison": {"previous": previous["version"], "current": target["version"],
                               "metric": next(col["label"] for col in target["columns"] if col["key"] == "value"),
                               "oldExport": previous["export"], "newExport": target["export"],
                               "changes": changes, "unchanged": unchanged}}

    def handoff_draft(self, text, id, *, version=None):
        """Use the selected completed immutable result, without model or send tools."""
        if type(id) is not int or id < 1:
            raise UserError("请先打开要交接的工作台。")
        with self.lock:
            snapshot = self.get(id, version)["structuredAnalyses"][0]
            export = snapshot.get("export")
            if snapshot["status"] != "complete" or not export:
                raise UserError("这版分析还没有完成，请等待结果后再生成交接草稿。")
            title, version = snapshot["title"], snapshot["version"]
            uri = f"resource:{export['id']}/{export['version']}"
            body = (
                f"### 交接草稿（未发送）\n\n"
                f"依据：{title} · 第 {version} 版。\n\n"
                f"{snapshot['summary']}\n\n"
                f"[打开本版依据]({uri})"
            )
            with self.store.connect() as db:
                q = message(db, "用户", text.strip())
                reply = message(db, "云仪", body, reply_to=q, detail={"structured": id})
            self.resources.attach(reply, export["id"], export["version"])
        self.emit("timeline", {})
        return {"id": q, "reply_id": reply}

    def _read(self, resource):
        return self.resources.read(resource["id"], resource["version"], 0, MAX_FILE)

    def _seed(self, id, version, objective, selection, sources):
        kind = selection.get("_kind", "supply")
        domain = self.domains.get(kind)
        title = domain.TITLE if domain else "缺料分析"
        columns = getattr(domain, "COLS", ()) if domain else COLS
        visible_sources = csv_workspace.active_sources(sources)[:1] if kind == "csv" else sources
        return {
            "id": id, "version": version, "title": title, "objective": objective, "domain": kind,
            "acceptsAppend": bool(getattr(domain, "ACCEPTS_APPEND", False)),
            "status": "loading", "columns": [{"key": key, "label": label} for key, label in columns],
            "rows": [], "selection": selection,
            "evidence": [_evidence(source, f"原始来源 · SHA-256 {source['sha256'][:12]}") for source in visible_sources],
            "summary": "正在读取本版来源。" if domain else "正在核对订单、BOM、库存、在途和审批。此分析不会下单或修改库存。",
        }

    def _queue(self, snapshot, sources, reply):
        self.emit("timeline", {})
        self.pool.submit(self._complete, snapshot, sources, reply)

    def _complete(self, payload, sources, reply):
        seed = payload
        export_data = None
        audit = []
        domain = self.domains.get(payload["selection"].get("_kind"))
        try:
            if domain:
                result = domain.project(sources, payload["selection"], self._read)
                audit = result.get("audit", [])
                fields = ("columns", "rows", "summary", "spatial", "geography", "drafts", "notices", "controls", "status", "state", "timeCoverage")
                payload = {**payload, "status": "complete", **{k: result[k] for k in fields if k in result},
                           "audit": audit[:MAX_AUDIT]}
                if "visual" in result:
                    issues = []
                    visual = normalized_component(result["visual"], issues=issues)
                    if visual is not None and not issues and not (visual["state"] or visual["computed"]):
                        payload["visual"] = visual
                        bindings = _visual_evidence(visual["layout"], payload["rows"], result.get("visualEvidence"))
                        if bindings:
                            payload["visualEvidence"] = bindings
                    else:
                        payload["status"] = "partial"
                        payload["summary"] += " 可视化未通过校验，原始数据仍可核对。"
            else:
                rows, audit = _calculate(sources, payload["selection"], self._read)
                payload = {**payload, "status": "complete", "rows": rows, "audit": audit[:MAX_AUDIT],
                           "summary": (f"截止 {payload['selection']['deadline']}，核对 {len(rows)} 项订单物料；"
                                       f"其中 {sum(x['values']['shortage'] > 0 for x in rows)} 项有缺口。"
                                       "未下单，未修改库存。")}
                if len(audit) > MAX_AUDIT:
                    payload["summary"] += f"现场展示前 {MAX_AUDIT} 条排除依据；完整 {len(audit)} 条见导出。"
            # Reject malformed producer output before it can invalidate a whole
            # timeline (including unrelated tasks) or create an unusable export.
            if domain and (not _SNAPSHOT_VALIDATOR.is_valid(payload)
                           or not isinstance(audit, list)
                           or any(not _EVIDENCE_VALIDATOR.is_valid(item) for item in audit[MAX_AUDIT:])):
                raise UserError("工作台结果格式无效。本版未生成结论或导出。")
            try:
                exported = {**payload, "audit": audit}
                if "batchRefs" in payload.get("state", {}) and payload.get("domain") == "csv":
                    exported["state"] = {k: v for k, v in payload["state"].items() if k != "batchRefs"}
                serial = _json(exported)
            except (TypeError, ValueError, RecursionError) as exc:
                raise UserError("工作台结果格式无效。本版未生成结论或导出。") from exc
            # An empty grouped CSV result is still comparable evidence: it proves
            # that a previous group's observations no longer match this version.
            empty_csv_group = (payload.get("domain") == "csv" and payload["status"] == "complete"
                               and payload["selection"].get("group") and payload["selection"].get("value"))
            if payload["status"] in {"complete", "partial"} and (payload["rows"] or empty_csv_group):
                export_data = serial.encode("utf-8")
        except UserError as error:
            payload = {**seed, "status": "failed", "summary": str(error)}
        except Exception:
            payload = {**seed, "status": "failed", "summary": "读取来源失败，未生成业务结论。"}
        id, version = payload["id"], payload["version"]
        with self.lock:
            if self.closed:
                return
            with self.store.connect() as db:
                current = db.execute("SELECT version FROM supply_analysis WHERE id=?", (id,)).fetchone()
            if current is None or current["version"] != version:
                return  # Late computation can neither publish nor attach deliverables.
            if export_data is not None:
                try:
                    ref = self.resources.register_for_message(
                        reply, export_data, f"{payload['title']}-{id}-v{version}.json", source="assistant",
                    )
                    payload["export"] = _ref(ref)
                except (OSError, ValueError, UserError):
                    payload["summary"] += " 本地导出未能保存。"
            with self.store.connect() as db:
                db.execute("UPDATE supply_analysis_version SET payload=? WHERE id=? AND version=?",
                           (_json(payload), id, version))
                details = ""
                if payload["status"] == "complete" and domain is None:
                    # Compact historical reading view; export retains all rows/evidence.
                    details = "\n" + "；".join(
                        f"{v['orderId']} / {v['sku']}：需求 {v['required']}，可分配 {v['allocated']}，缺口 {v['shortage']}"
                        for v in (r["values"] for r in payload["rows"][:20])
                    )
                    if len(payload["rows"]) > 20:
                        details += "；其余详见本版导出。"
                db.execute("UPDATE message SET body=? WHERE id=?",
                           (f"{payload['title']} · 第 {version} 版。{payload['summary']}{details}", reply))
        self.emit("timeline", {})

    def from_chat(self, text, id=None, files=None, *, version=None):
        is_supply = bool(re.search(r"缺料|物料短缺|shortage", text, re.I))
        path_supplied = bool(_paths(text))
        matched = [kind for kind, domain in self.domains.items() if kind != "csv" and domain.matches(text)] if files is not None or path_supplied else []
        if len(matched) > 1:
            raise UserError("一次只创建一个工作台，请分别提交不同类型的材料。")
        kind = matched[0] if matched else None
        if type(id) is int and files is not None:
            if (result := self._revise_domain(id, text, new_uploads=files, expected=version)) is not None:
                return result
        if kind:
            domain = self.domains.get(kind)
            if files is None and not self.trust.permits("files"):
                raise UserError("读取已有本地路径需要全局执行授权，也可以直接点击添加文件。")
            supported = getattr(domain, "SUPPORTED", SUPPORTED)
            batch = _uploaded_files(files, supported) if files is not None else _files(text, supported)
            selection = {**domain.initial_selection(text), "_kind": kind}
            return self._start(text, selection, batch)
        if (not is_supply and isinstance(files, list) and files
                and all(isinstance(item, dict) and isinstance(item.get("name"), str)
                        and Path(item["name"]).suffix.lower() in csv_workspace.SUPPORTED for item in files)
                and any(Path(item["name"]).suffix.lower() == ".csv" for item in files)):
            batch = csv_workspace.validate_upload(_uploaded_files(files, csv_workspace.SUPPORTED))
            return self._start(text, {**csv_workspace.initial_selection(text), "_kind": "csv"}, batch)
        if files is not None and not is_supply:
            raise UserError("请说明这些材料用于什么分析。当前版本只会按已支持的工作台格式处理材料。")
        if is_supply and (path_supplied or files is not None):
            if files is None and not self.trust.permits("files"):
                raise UserError("读取本地分析来源需要全局执行授权。请输入「开启全局执行授权」并确认。")
            dates = re.findall(DATE, text)
            if not dates:
                raise UserError("请在问题中注明分析截止日（YYYY-MM-DD）。")
            # Prefer the date explicitly tied to the cutoff over dates in paths.
            match = re.search(rf"(?:截止(?:日期|日|到)?|最晚)\s*[:：]?\s*({DATE})", text)
            selection = {"deadline": _date(match[1] if match else dates[-1]),
                         "includeSubstitutes": not self._no_substitutes(text), "inboundOverrides": {}}
            return self._start(text, selection, _uploaded_files(files) if files is not None else _files(text))
        if type(id) is int:
            with self.store.connect() as db:
                row = db.execute("SELECT v.selection FROM supply_analysis a JOIN supply_analysis_version v "
                                 "ON v.id=a.id AND v.version=a.version WHERE a.id=?", (id,)).fetchone()
            if row and json.loads(row["selection"]).get("_kind") in self.domains:
                return self._revise_domain(id, text, expected=version)
            return self._followup(id, text)
        return None

    @staticmethod
    def _no_substitutes(text):
        return bool(re.search(r"(?:不(?:再)?(?:考虑|使用|允许|计入|纳入)|去掉|取消|禁用|排除|不用)[^。；，,\n]{0,12}替代", text))

    def _freeze(self, files):
        sources = []
        for name, suffix, raw in files:
            ref = _ref(self.resources.register(raw, name))
            sources.append({"resource": ref, "suffix": suffix, "sha256": hashlib.sha256(raw).hexdigest(), "sourceBytes": len(raw)})
        return sources

    def _start(self, text, selection, files):
        # Freeze bytes so recalculation never reads mutable source paths again.
        sources = self._freeze(files)
        domain = self.domains.get(selection.get("_kind"))
        with self.lock, self.store.connect() as db:
            mid = message(db, "用户", text.strip())
            reply = message(db, "云仪", f"正在按指定来源做只读{domain.TITLE if domain else '缺料分析'}。", reply_to=mid)
            db.execute("UPDATE message SET detail=? WHERE id=?", (_json({"structured": reply}), reply))
            db.execute("INSERT INTO supply_analysis VALUES(?,?,?,?)", (reply, 1, text.strip(), _json(sources)))
            payload = self._seed(reply, 1, text.strip(), selection, sources)
            db.execute("INSERT INTO supply_analysis_version VALUES(?,?,?,?,?)",
                       (reply, 1, mid, _json(selection), _json(payload)))
        for source in sources:
            ref = source["resource"]
            self.resources.attach(reply, ref["id"], ref["version"])
        self._queue(payload, sources, reply)
        return {"id": mid, "reply_id": reply, "structured": reply}

    def action(self, id, version, action, payload):
        if (type(id) is not int or type(version) is not int or not isinstance(action, str)
                or not re.fullmatch(r"[a-z][a-z0-9_]{0,47}", action) or not isinstance(payload, dict)
                or not all(isinstance(k, str) and isinstance(v, str) for k, v in payload.items())
                or len(_json(payload)) > 4096):
            raise UserError("工作台操作格式无效。")
        result = self._revise_domain(id, "", action=action, args=payload, expected=version)
        if result is None:
            raise UserError("当前工作台不支持此操作。")
        return result

    def _revise_domain(self, id, text, *, action=None, args=None, expected=None, new_uploads=None):
        new_sources = []
        with self.lock:
            with self.store.connect() as db:
                row = db.execute("""
                    SELECT a.*,v.request,v.selection,v.payload FROM supply_analysis a JOIN supply_analysis_version v
                    ON a.id=v.id AND a.version=v.version WHERE a.id=?
                """, (id,)).fetchone()
            if row is None:
                return None
            previous = json.loads(row["selection"])
            kind = previous.get("_kind")
            domain = self.domains.get(kind)
            if domain is None:
                return None
            if action and expected is not None and row["version"] != expected:
                raise UserError("工作台已更新，请查看最新版本后重试。")
            old = json.loads(row["payload"])
            sources = json.loads(row["sources"])
            if new_uploads is not None:
                append_matches = getattr(domain, "append_matches", lambda _text: False)
                if not getattr(domain, "ACCEPTS_APPEND", False) or not append_matches(text):
                    return None
                if expected is not None and row["version"] != expected:
                    raise UserError("工作台已更新，请查看最新版本后重试。")
                batch = _uploaded_files(new_uploads, getattr(domain, "SUPPORTED", SUPPORTED))
                if kind == "csv":
                    batch = csv_workspace.validate_upload(batch, previous)
                    current = {(item["resource"]["name"], item["sha256"]) for item in csv_workspace.active_sources(sources)}
                    updated = {(name, hashlib.sha256(raw).hexdigest()) for name, _suffix, raw in batch}
                    additions = batch if current != updated else []
                else:
                    known = {source["sha256"] for source in sources}
                    additions = []
                    for file in batch:
                        digest = hashlib.sha256(file[2]).hexdigest()
                        if digest not in known:
                            additions.append(file)
                            known.add(digest)
                if len(sources) + len(additions) > MAX_FILES or sum(source.get("sourceBytes", 0) for source in sources) + sum(len(f[2]) for f in additions) > MAX_TOTAL:
                    raise UserError("工作台累计最多 20 份材料、24 MB。")
                if not additions:
                    return {"structured": id, "unchanged": True}
                new_sources = self._freeze(additions)
                sources.extend(new_sources)
                selection = {**previous}
            elif action:
                apply = getattr(domain, "apply", None)
                text = getattr(domain, "ACTION_LABELS", {}).get(action)
                if apply is None or not text:
                    return None
                selection = apply(action, args, previous, {**old.get("state", {}), **old})
                if selection is None:
                    return {"structured": id, "unchanged": True}
            elif re.fullmatch(r"\s*(?:请)?重新计算[。！!]?\s*", text):
                selection = {**previous}
            else:
                selection = domain.followup(text, previous, {**old.get("state", {}), **old})
                if selection is None and kind == "csv" and old["status"] in {"complete", "partial"}:
                    selection = csv_workspace.exact_value_followup(text, previous, sources, self._read)
                if selection is None:
                    return None
                if expected is not None and row["version"] != expected:
                    raise UserError("工作台已更新，请查看最新版本后重试。")
                if selection == previous:
                    return {"structured": id, "unchanged": True}
            selection = {**selection, "_kind": kind}
            version = row["version"] + 1
            payload = self._seed(id, version, row["objective"], selection, sources)
            with self.store.connect() as db:
                mid = message(db, "用户", text.strip())
                reply = message(db, "云仪", "正在更新工作台，原版本保留。", reply_to=mid,
                                detail={"structured": id})
                db.execute("UPDATE supply_analysis SET version=?,sources=? WHERE id=?",
                           (version, _json(sources), id))
                db.execute("INSERT INTO supply_analysis_version VALUES(?,?,?,?,?)",
                           (id, version, mid, _json(selection), _json(payload)))
                self._supersede(db, row, old)
            for source in new_sources:
                ref = source["resource"]
                self.resources.attach(reply, ref["id"], ref["version"])
            self._queue(payload, sources, reply)
            return {"id": mid, "reply_id": reply, "structured": id}

    @staticmethod
    def _mark_inactive(db, row, old, summary):
        old.update(status="failed", summary=summary)
        db.execute("UPDATE supply_analysis_version SET payload=? WHERE id=? AND version=?",
                   (_json(old), row["id"], row["version"]))
        # An interrupted reply must not show “still calculating” in history.
        db.execute("""UPDATE message SET body=? WHERE reply_to=? AND role='云仪'
                   AND json_extract(detail,'$.structured')=?""",
                   (f"{old['title']} · 第 {row['version']} 版。{old['summary']}",
                    row["request"], row["id"]))

    def _supersede(self, db, row, old):
        if old["status"] == "loading":
            self._mark_inactive(db, row, old, "此计算已被更新的选择替代，未发布旧结果。")

    def _followup(self, id, text):
        disable = self._no_substitutes(text)
        enable = not disable and bool(re.search(r"(?:允许|恢复|计入|使用)[^，。；\n]{0,10}已(?:批准|审批|签批)替代", text))
        deadline = re.search(rf"(?:截止(?:日期|日|到)?|最晚)(?:改(?:为|到|成))?\s*[:：]?\s*({DATE})", text)
        other = text[:deadline.start()] + text[deadline.end():] if deadline else text
        defer_words = bool(re.search(r"推迟|延后|改期|延期|改到|延至", other))
        refresh = bool(re.fullmatch(r"\s*(?:请)?重新计算[。！!]?\s*", text))
        if not (disable or enable or defer_words or deadline or refresh):
            return None
        with self.lock, self.store.connect() as db:
            row = db.execute("""
                SELECT a.*,v.request,v.selection,v.payload FROM supply_analysis a JOIN supply_analysis_version v
                ON a.id=v.id AND a.version=v.version WHERE a.id=?
            """, (id,)).fetchone()
            if row is None:
                return None
            old = json.loads(row["payload"])
            selection = json.loads(row["selection"])
            if disable or enable:
                selection["includeSubstitutes"] = enable
            if deadline:
                selection["deadline"] = _date(deadline[1])
            if defer_words:
                change = re.search(
                    rf"(?:在途(?:采购)?(?:单号)?\s*[:：]?)?\s*([A-Za-z0-9][A-Za-z0-9_.-]*)\s*"
                    rf"(?:的?到货(?:日期|时间)?)?\s*(?:推迟|延后|改期|延期|改到|延至)(?:到|至|为)?\s*({DATE})",
                    other,
                )
                if not change:
                    raise UserError("请说清在途单号和新日期，例如：把在途 PO-17 推迟到 2026-12-20。")
                key = _identifier(change[1])
                selection["inboundOverrides"][key] = _date(change[2])
                if len(selection["inboundOverrides"]) > 120:
                    raise UserError("单项分析最多调整 120 条在途记录。")
            version = row["version"] + 1
            sources = json.loads(row["sources"])
            payload = self._seed(id, version, row["objective"], selection, sources)
            mid = message(db, "用户", text.strip())
            reply = message(db, "云仪", "正在用同一批来源重新计算，原版本保留。", reply_to=mid,
                            detail={"structured": id})
            db.execute("UPDATE supply_analysis SET version=? WHERE id=?", (version, id))
            db.execute("INSERT INTO supply_analysis_version VALUES(?,?,?,?,?)",
                       (id, version, mid, _json(selection), _json(payload)))
            self._supersede(db, row, old)
        self._queue(payload, sources, reply)
        return {"id": mid, "reply_id": reply, "structured": id}
