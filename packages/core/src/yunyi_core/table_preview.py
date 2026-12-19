"""Bounded previews of immutable, previously registered spreadsheet resources."""

import csv
import io
import re
from datetime import date
from itertools import islice
from pathlib import PurePath
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from .errors import UserError

SUFFIXES = {".csv", ".xlsx"}
MAX_BYTES = 8 * 1024 * 1024
MAX_ROWS, MAX_COLUMNS = 120, 20
_MAX_CELL_CHARS = 500
_XLSX_MAX_COLUMNS = 16_384
_FILTER_DATE = re.compile(
    r"(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2})(?:[ T](?:[01][0-9]|2[0-3]):[0-5][0-9]"
    r"(?::[0-5][0-9](?:\.[0-9]{1,6})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])?)?)?"
)


def preview(name, raw, sheet=0, months=0):
    """Read values only: no formulas, macros, external links or filesystem writes."""
    if type(sheet) is not int or sheet < 0:
        raise UserError("工作表编号无效。")
    if type(months) is not int or not 0 <= months <= 12:
        raise UserError("月份范围无效。")
    scan = 5000 if months else MAX_ROWS
    size_truncated = False
    filter_header = None
    source_rows = None
    try:
        if PurePath(name).suffix.lower() == ".xlsx":
            with ZipFile(io.BytesIO(raw)) as archive:
                entries = archive.infolist()
                if len(entries) > 256 or sum(entry.file_size for entry in entries) > 32 * 1024 * 1024:
                    raise UserError("工作簿解包范围过大，可下载原文件。")
            with io.BytesIO(raw) as source:
                book = load_workbook(source, read_only=True, data_only=True, keep_links=False)
                try:
                    sheets = [ws for ws in book.worksheets if ws.sheet_state == "visible"]
                    if not 0 <= sheet < len(sheets) <= 24:
                        raise UserError("工作表不存在或数量超出预览范围。")
                    names = [ws.title for ws in sheets]
                    ws = sheets[sheet]
                    size_truncated = (ws.max_column or 0) > MAX_COLUMNS
                    if months and (size_truncated or ws.max_column is None):
                        # Inspect the complete first row only. The data rows stay
                        # bounded to the same width as an ordinary preview.
                        if ws.max_column and ws.max_column > _XLSX_MAX_COLUMNS:
                            raise UserError("原表列数超出工作簿范围，未筛选原表。")
                        filter_header = next(ws.iter_rows(
                            max_col=ws.max_column or _XLSX_MAX_COLUMNS, max_row=1, values_only=True,
                        ), ())
                    rows = list(islice(ws.iter_rows(max_col=MAX_COLUMNS + 1, values_only=True), scan + 2))
                    if ws.max_column:
                        rows = [row[:ws.max_column] for row in rows]
                    else:
                        width = max((max((i for i, value in enumerate(row, 1) if value is not None),
                                          default=0) for row in rows), default=0)
                        rows = [row[:width] for row in rows]
                finally:
                    book.close()
        else:
            if sheet:
                raise UserError("CSV 只有一张表。")
            names = ["数据"]
            reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
            rows, source_rows = [], []
            start_line = 1
            for row in reader:
                if row:
                    rows.append(row)
                    source_rows.append(start_line)
                    if len(rows) >= scan + 2:
                        break
                start_line = reader.line_num + 1
    except (BadZipFile, InvalidFileException, csv.Error, UnicodeError, ValueError, OSError, KeyError, SyntaxError) as error:
        raise UserError("无法读取此表格，可以下载原文件查看。") from error
    if source_rows is None:
        source_rows = list(range(1, len(rows) + 1))
    header = rows[0] if rows else ()
    filter_note = ""
    if months:
        if len(rows) > scan + 1:
            raise UserError("原表超过 5000 行，无法完整核对月份范围。请先在数据工作台处理。")
        matches = [i for i, label in enumerate(header if filter_header is None else filter_header)
                   if str(label).strip().lower() in ("日期", "时间", "月份", "年月", "date", "month", "timestamp")]
        if len(matches) != 1:
            raise UserError("没有唯一明确的日期列；保留原表，可清除日期筛选。")
        column = matches[0]
        if column >= MAX_COLUMNS:
            raise UserError(f"日期列超出预览的前 {MAX_COLUMNS} 列，未筛选原表。")

        def month(row):
            cell = str(row[column]).strip() if column < len(row) else ""
            found = _FILTER_DATE.fullmatch(cell)
            if not found:
                return None
            # Calendar filtering follows the date printed in the file. A valid
            # offset is part of the source timestamp, not a UTC month conversion.
            year, part = int(found[1]), int(found[2])
            try:
                date(year, part, int(found[3] or 1))
            except ValueError:
                return None
            return year * 12 + part - 1

        values = [(row, source_row, month(row)) for row, source_row in zip(rows[1:], source_rows[1:])
                  if any(cell is not None and cell != "" for cell in row)]
        if not values or any(at is None for _, _, at in values):
            raise UserError("日期列包含空值或无法识别的日期，未筛选原表。")
        last = max(at for _, _, at in values)
        start = last - months + 1
        selected = [(row, source_row) for row, source_row, at in values if at >= start]
        rows = [header, *(row for row, _ in selected)]
        source_rows = [source_rows[0], *(source_row for _, source_row in selected)]
        filter_note = f"{start // 12:04d}-{start % 12 + 1:02d} 至 {last // 12:04d}-{last % 12 + 1:02d}（按表内最后月份）"
    width = min(MAX_COLUMNS, max(map(len, rows), default=0))
    truncated = size_truncated or len(rows) > MAX_ROWS + 1 or any(len(row) > width for row in rows)

    def value(row, index):
        if index >= len(row) or row[index] is None:
            return ""
        cell = str(row[index])
        # Keep the display limit but distinguish excerpts from complete values.
        return cell[:_MAX_CELL_CHARS - 1] + "…" if len(cell) > _MAX_CELL_CHARS else cell

    header = rows[0] if rows else ()
    return {"sheet": sheet, "sheets": names, "columns": [value(header, i) or f"列 {i + 1}" for i in range(width)],
            "rows": [[value(row, i) for i in range(width)] for row in rows[1:MAX_ROWS + 1]],
            "source_rows": source_rows[1:MAX_ROWS + 1], "truncated": truncated, "filter_note": filter_note}
