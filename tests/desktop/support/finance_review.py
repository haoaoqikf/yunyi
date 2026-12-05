"""Controlled finance test adapter over explicit invoice, ledger and approval files.

Amounts are integer fen; references never match by supplier names or amounts alone.
The approval PDF is human-readable source evidence, not signature verification.
"""
import csv
import hashlib
import io
import json
import re
from collections import defaultdict
from zipfile import BadZipFile, ZipFile

from yunyi_core.errors import UserError
from yunyi_core.supply_analysis import MAX_RESULT_ROWS, MAX_ROW_EVIDENCE, MAX_ROWS, _clean, _date, _evidence, _identifier, _unique

TITLE = "财务对账"
COLS = (
    ("reference", "业务记录"), ("supplier", "供应商"), ("amount", "应付／流水"),
    ("settled", "净支付"), ("difference", "未付／异常"), ("status", "结论"),
)
INVOICE = ("invoice_id", "supplier_id", "supplier_name", "invoice_date", "amount")
LEDGER = ("account_id", "transaction_id", "supplier_id", "booked_date", "kind", "amount", "allocations")
APPROVAL = ("account_id", "refund_id", "received_date", "status", "signed_by")
_MONTH = re.compile(r"(?<!\d)(\d{4})(?:[-/]|\s*年\s*)(1[0-2]|0?[1-9])(?!\d|[-/]\d)(?:\s*月)?")


def matches(text):
    return bool(re.search(r"对账|核对.{0,18}(?:发票|流水)|(?:流水|发票).{0,24}(?:发票|流水).{0,14}对一下|reconcil", text, re.I))


def selection(text, previous=None):
    period = _MONTH.search(text)
    received = bool(re.search(r"(?:实际到账|到账)(?:月份|月|日|日期)?", text))
    booking = bool(re.search(r"(?:流水|银行)?(?:记账|入账)(?:月份|月|日|日期)?", text))
    fees = "手续费" in text
    retry = bool(re.fullmatch(r"\s*(?:请)?重新(?:计算|对账)[。！!]?\s*", text))
    if previous is not None and not (period or received or booking or fees or retry):
        return None
    result = dict(previous or {"period": "", "refundBasis": "booked", "splitFees": False})
    if period:
        result["period"] = f"{period[1]}-{int(period[2]):02}"
    if received and booking:
        raise UserError("请明确退款使用到账月份还是流水记账月份。")
    if received or booking:
        result["refundBasis"] = "received" if received else "booked"
    if fees:
        result["splitFees"] = not bool(re.search(r"(?:不|取消|不用)[^。；，,]{0,10}(?:单独|另)(?:列|计)[^。；，,]{0,6}手续费", text))
    return result


def _amount(raw):
    value = _clean(raw)
    if not re.fullmatch(r"[0-9]{1,12}(?:\.[0-9]{1,2})?", value):
        raise UserError("金额须为正数且最多两位小数，字段使用人民币元。")
    number, _, cents = value.partition(".")
    result = int(number) * 100 + int(cents.ljust(2, "0"))
    if not result:
        raise UserError("金额不可为零。")
    return result


def _money(cents):
    return f"{'-' if cents < 0 else ''}¥{abs(cents) // 100:,}.{abs(cents) % 100:02d}"


def _allocations(value, total):
    if not _clean(value):
        return ()
    allocations = {}
    for entry in _clean(value).split("|"):
        ref, eq, amount = entry.partition("=")
        iid = _identifier(ref)
        if not eq or iid in allocations:
            raise UserError("流水的拆分分配须使用 invoice_id=amount，并且不可重复同一发票。")
        allocations[iid] = _amount(amount)
    if sum(allocations.values()) != total:
        raise UserError("流水的分配金额合计与流水金额不等，未计入账目。")
    return tuple(sorted(allocations.items()))


def _records(source, sheet, iterator, fields):
    iterator = enumerate(iterator, 1)
    header = [_clean(v).casefold() for v in next(iterator, (1, []))[1]]
    while header and not header[-1]:
        header.pop()
    if not set(fields).issubset(header):
        return None
    if len(header) > 80 or len(set(header)) != len(header):
        raise UserError("对账表头有重复字段或字段过多。")
    offsets = [header.index(name) for name in fields]
    rows = []
    for line_no, row in iterator:
        if line_no > MAX_ROWS + 1 or len(row) > 80:
            raise UserError("单张对账表超出 5000 条记录或 80 列。")
        if not any(_clean(v) for v in row):
            continue
        if max(offsets) >= len(row):
            raise UserError("对账来源存在不完整记录。")
        values = dict(zip(fields, (row[i] for i in offsets), strict=True))
        loc = f"{sheet} · 第 {line_no} 行" if sheet else f"第 {line_no} 行"
        rows.append((values, _evidence(source, loc)))
    return rows


def _read_records(source, data):
    suffix = source["suffix"]
    try:
        if suffix == ".csv":
            rows = _records(source, "", csv.reader(io.StringIO(data.decode("utf-8-sig")), strict=True), LEDGER)
            if rows is None:
                raise UserError("流水 CSV 缺少约定字段。")
            return "ledger", rows
        if suffix == ".xlsx":
            from openpyxl import load_workbook

            with ZipFile(io.BytesIO(data)) as archive:
                entries = archive.infolist()
                if len(entries) > 256 or sum(x.file_size for x in entries) > 32 * 1024 * 1024:
                    raise UserError("发票工作簿解包范围过大。")
            book = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
            try:
                if len(book.worksheets) > 16:
                    raise UserError("发票工作表数量过多。")
                tables = []
                for sheet in book.worksheets:
                    if (sheet.max_column or 0) > 80 or (sheet.max_row or 0) > MAX_ROWS + 1:
                        raise UserError("发票工作表范围过大。")
                    rows = _records(source, sheet.title, sheet.iter_rows(values_only=True, max_col=80), INVOICE)
                    if rows is not None:
                        tables.append(rows)
                if not tables:
                    raise UserError("发票工作簿缺少约定字段。")
                return "invoice", [r for rows in tables for r in rows]
            finally:
                book.close()
        if suffix == ".pdf":
            from pypdf import PdfReader
            from pypdf.errors import PdfReadError

            try:
                reader = PdfReader(io.BytesIO(data))
                if reader.is_encrypted or len(reader.pages) > 32:
                    raise UserError("更正 PDF 不得加密或超过 32 页。")
                approvals = []
                for page_no, page in enumerate(reader.pages, 1):
                    pdf_text = page.extract_text() or ""
                    for record in re.split(r"(?im)(?=^[ \t]*account_id[ \t]*:)", pdf_text):
                        fields = defaultdict(list)
                        for key, value in re.findall(r"(?m)^[ \t]*([a-z_]+)[ \t]*:[ \t]*([^\r\n]+)", record):
                            fields[key].append(value.strip())
                        if any(len(fields[k]) != 1 for k in APPROVAL if k != "signed_by") or len(fields["signed_by"]) > 1:
                            continue
                        approvals.append((
                            {k: fields[k][0] if fields[k] else "" for k in APPROVAL},
                            _evidence(source, f"第 {page_no} 页", page=page_no),
                        ))
                if not approvals:
                    raise UserError("更正 PDF 没有可读取的结构化退款记录。")
                return "approval", approvals
            except PdfReadError as error:
                raise UserError("更正 PDF 损坏，无法读取。") from error
        raise UserError("财务对账只支持流水 CSV、发票 XLSX 和更正 PDF。")
    except UserError:
        raise
    except (BadZipFile, ValueError, RuntimeError, OSError, UnicodeError, csv.Error, KeyError) as error:
        raise UserError("无法读取对账来源。") from error


def _invoice(r):
    return _identifier(r["supplier_name"]), _date(r["invoice_date"]), _amount(r["amount"])


def _movement(r):
    kind = _clean(r["kind"]).casefold()
    if kind not in {"payment", "refund", "fee"}:
        raise UserError("流水类型须为 payment、refund 或 fee。")
    amount = _amount(r["amount"])
    allocations = _allocations(r["allocations"], amount)
    if kind == "fee" and allocations:
        raise UserError("手续费不可分配给发票。")
    supplier = "" if kind == "fee" else _identifier(r["supplier_id"])
    return supplier, _date(r["booked_date"]), kind, amount, allocations


def _add(rows, identity, label, supplier, amount, settled, difference, status, evidence):
    if len(evidence) > MAX_ROW_EVIDENCE:
        raise UserError("单项对账依据过多，请缩小分析范围。")
    key = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode("utf-8")).hexdigest()
    rows.append({"key": key, "values": {
        "reference": label, "supplier": supplier, "amount": _money(amount),
        "settled": _money(settled) if settled is not None else "—",
        "difference": _money(difference) if difference is not None else "—",
        "status": status,
    }, "evidence": evidence})


def project(sources, chosen, read):
    """Return the common structured snapshot fields for an immutable input selection."""
    groups = defaultdict(list)
    for source in sources:
        group, records = _read_records(source, read(source["resource"]))
        groups[group].extend(records)
    if not groups["invoice"] or not groups["ledger"]:
        raise UserError("财务对账至少需要一份有记录的发票 XLSX 和流水 CSV。")
    if sum(len(group) for group in groups.values()) > MAX_ROWS:
        raise UserError("财务对账最多接受 5000 条来源记录。")
    audit = []
    invoices = _unique(groups["invoice"], lambda r: (_identifier(r["supplier_id"]), _identifier(r["invoice_id"])),
                       _invoice, audit)
    movements = _unique(groups["ledger"], lambda r: (_identifier(r["account_id"]), _identifier(r["transaction_id"])),
                       _movement, audit)
    approval_by_txn = defaultdict(list)
    for r, evidence in groups["approval"]:
        key = _identifier(r["account_id"]), _identifier(r["refund_id"])
        if _clean(r["status"]).casefold() != "approved" or not _clean(r["signed_by"]):
            audit.append({**evidence, "excerpt": f"{key[0]} / {key[1]}：无书面签批，未采用"})
            continue
        approval_by_txn[key].append((_date(r["received_date"]), evidence))
    invoice_data = {key: (name, invoice_date, amt, evidence) for key, (name, invoice_date, amt), evidence in invoices}
    periods = {d[:7] for _, (_, d, _), _ in invoices}
    period = chosen.get("period") or (next(iter(periods)) if len(periods) == 1 else "")
    if not period:
        raise UserError("发票涉及多个月份，请说明要核对哪个月（例如 2026-11）。")
    if period not in periods:
        raise UserError("没有找到指定月份的发票，请核对月份与来源。")
    applied = defaultdict(int)
    invoice_evidence = defaultdict(list)
    rows = []
    cross_month = unresolved = unresolved_refunds = fee_total = 0
    for key, (supplier, booked, kind, amount, allocations), ledger_evidence in movements:
        refs = [(supplier, iid) for iid, _ in allocations]
        txn_name = f"{key[0]} / {key[1]}"
        approved = approval_by_txn.get(key, [])
        when = booked
        evidence = [ledger_evidence]
        if kind == "refund":
            dates = {d for d, _ in approved}
            if len(dates) > 1:
                raise UserError(f"退款 {txn_name} 的签批到账日期互相冲突。")
            if dates:
                received = next(iter(dates))
                evidence.extend(item for _, item in approved)
                if chosen["refundBasis"] == "received":
                    when = received
                if booked[:7] != received[:7] and period in {booked[:7], received[:7]}:
                    cross_month += 1
                    _add(rows, ("refund", *key), txn_name, supplier, amount, None, None,
                         f"跨月退款 · {booked[:7]} → {received[:7]} · 本期{'计入' if when[:7] == period else '不计入'}",
                         evidence)
            elif chosen["refundBasis"] == "received" and booked[:7] <= period:
                unresolved += 1
                unresolved_refunds += 1
                _add(rows, ("refund", *key), txn_name, supplier, amount, None, None, "待核对 · 缺少签批到账日期", evidence)
                continue
        if when[:7] > period:
            continue
        if kind == "fee":
            if when[:7] == period:
                fee_total += amount
                if chosen["splitFees"]:
                    _add(rows, ("fee", *key), txn_name, "—", amount, None, None, "手续费 · 独立列示", evidence)
            continue
        if not allocations or any(ref not in invoice_data for ref in refs):
            # A partly invalid split is not applied. Never infer a party using a name.
            if when[:7] == period or any(invoice_data.get(ref, ("", "", 0, {}))[1][:7] == period for ref in refs):
                unresolved += 1
                _add(rows, ("unallocated", *key), txn_name + " · 待核对", supplier, amount, None, None,
                     "待核对 · 缺少有效发票匹配", evidence)
            continue
        for iid, allocated in allocations:
            ref = supplier, iid
            if invoice_data[ref][1][:7] == period:
                applied[ref] += allocated if kind == "payment" else -allocated
                invoice_evidence[ref].extend(evidence)
    due = settled = unpaid = 0
    invoice_rows = []
    for (supplier, invoice), (name, invoice_date, amount, source) in invoice_data.items():
        if invoice_date[:7] != period:
            continue
        matched = applied[supplier, invoice]
        difference = amount - matched
        due += amount
        settled += matched
        unpaid += max(0, difference)
        _add(invoice_rows, ("invoice", supplier, invoice), f"{supplier} / {invoice}", f"{name} · {supplier}",
             amount, matched, difference,
             "未付清" if difference > 0 else "超付／待复核" if difference < 0 else "已结清",
             [source, *invoice_evidence[supplier, invoice]])
    if len(invoice_rows) + len(rows) > MAX_RESULT_ROWS:
        raise UserError("对账结果超过 500 行，请缩小材料范围。")
    basis = "签批到账月" if chosen["refundBasis"] == "received" else "流水记账月"
    summary = (f"{period} 核对 {len(invoice_rows)} 张发票：应付 {_money(due)}，净支付 {_money(settled)}，"
               f"未付 {_money(unpaid)}。退款按{basis}；发现 {cross_month} 笔跨月，"
               f"{unresolved} 笔流水待核对，手续费 {_money(fee_total)} 未冲减发票。未改账、未付款。")
    if unresolved_refunds:
        summary += f" 另有 {unresolved_refunds} 笔退款缺少签批到账日期；以上金额为暂算。"
    return {"rows": [*invoice_rows, *rows], "audit": audit,
            "summary": summary, "status": "partial" if unresolved_refunds else "complete"}


def initial_selection(text):
    return selection(text)


def followup(text, previous, snapshot):
    return selection(text, previous)
