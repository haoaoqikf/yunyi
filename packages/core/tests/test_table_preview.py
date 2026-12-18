from datetime import datetime
from io import BytesIO

import pytest
from openpyxl import Workbook

from support import harness
from yunyi_core.components import normalized_component
from yunyi_core.errors import UserError
from yunyi_core.storage import message
from yunyi_core.table_preview import preview


def test_open_registered_table_keeps_the_exact_bytes_and_adds_only_navigation(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        raw = "月份,营收\n2026-08,25\n2026-09,30\n2026-12,44\n".encode()
        ref = app.resources.register(raw, "营收.csv")
        with pytest.raises(UserError, match="尚未关联"):
            app.handlers["workspace.open_content"](target={"kind":"resource","id":ref["id"],"version":1}, kind="table", text="打开这个表格")
        with app.store.connect() as db:
            old = message(db, "云仪", "已有结果")
        app.resources.attach(old, ref["id"])
        where = app.resources.root / app.resources.metadata(ref["id"])["path"]
        before = where.stat().st_mtime_ns
        opened = app.handlers["workspace.open_content"](target={"kind":"resource","id":ref["id"],"version":1}, kind="table", text="打开这个表格")
        answer = app.handlers["resource.preview_table"](id=ref["id"], version=1, months=3)
        assert answer["rows"] == [["2026-12", "44"]]
        assert answer["filter_note"].startswith("2026-10 至 2026-12")
        assert (where.read_bytes(), where.stat().st_mtime_ns) == (raw, before)
        assert not provider.requests
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM agent_run").fetchone()[0] == 0
            assert db.execute("SELECT COUNT(*) FROM resource_version").fetchone()[0] == 1
            assert db.execute("SELECT COUNT(*) FROM message WHERE reply_to=?", (opened["id"],)).fetchone()[0] == 0
        assert app.resources.for_message(opened["id"])[0]["id"] == ref["id"]


def test_reopens_saved_inline_table_without_recreating_it(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        table = normalized_component({"type": "panel", "title": "营收明细",
                                      "layout": {"type": "vstack", "children": [
                                          {"type": "table", "title": "分月", "columns": ["月", "金额"],
                                           "rows": [["十一月", "32"], ["十二月", "44"]]}]}})
        assert table is not None
        with app.store.connect() as db:
            old = message(db, "云仪", "已有明细", detail={"components": [table]})
        result = app.handlers["panel.open_table"](id=old, block=0, text="打开这个表格")
        assert result["part"] == table and not provider.requests
        recent = app.timeline()["messages"][-1]
        assert recent["detail"]["table_panel"] == {"id": old, "block": 0, "title": "营收明细"}
        assert app.handlers["panel.open_table"](id=old, block=0)["part"] == table
        assert app.timeline()["messages"][-1]["id"] == recent["id"]
        with pytest.raises(UserError, match="找不到已保存"):
            app.handlers["panel.open_table"](id=old, block=1)


def test_workbook_reads_only_visible_sheet_values():
    book = Workbook()
    first = book.active
    first.title = "月份数据"
    first.append(("月份", "金额", "公式"))
    first.append(("2026-12", 150, "=1+9"))
    book.create_sheet("不读取").sheet_state = "hidden"
    out = BytesIO()
    book.save(out)
    doc = preview("源表.xlsx", out.getvalue())
    assert doc["rows"] == [["2026-12", "150", ""]]
    assert doc["sheets"] == ["月份数据"]
    with pytest.raises(UserError):
        preview("源表.xlsx", out.getvalue(), sheet=1)


def test_filter_refuses_to_guess_date_column_and_discloses_preview_bounds():
    with pytest.raises(UserError, match="唯一明确"):
        preview("表.csv", "说明,金额\n年末,100\n".encode(), months=3)
    raw = ("日期,金额\n" + "2026-12,10\n" * 125).encode()
    result = preview("表.csv", raw)
    assert result["truncated"] and len(result["rows"]) == 120


@pytest.mark.parametrize("clock", ["99:15", "23:60", "23:59:60", "12:30+00:99", "12:30+24:00"])
def test_month_filter_rejects_invalid_times_and_keeps_the_original_table(tmp_path, vault, clock):
    with harness(tmp_path, vault) as (app, provider):
        raw = f"日期,金额\n2026-09-01 09:05,25\n2026-12-01 {clock},44\n".encode()
        ref = app.resources.register(raw, "营收.csv")
        with app.store.connect() as db:
            old = message(db, "云仪", "已有原表")
        app.resources.attach(old, ref["id"])
        args = {"id": ref["id"], "version": ref["version"]}
        with pytest.raises(UserError, match="未筛选原表"):
            app.handlers["resource.preview_table"](**args, months=3)
        origin = app.handlers["resource.preview_table"](**args)
        assert origin["rows"] == [["2026-09-01 09:05", "25"], [f"2026-12-01 {clock}", "44"]]
        assert app.resources.read(ref["id"], ref["version"]) == raw
        assert not provider.requests


def test_month_filter_accepts_valid_excel_time_with_milliseconds():
    book = Workbook()
    book.active.append(("日期", "金额"))
    book.active.append((datetime(2026, 9, 2, 8, 9), 25))
    book.active.append((datetime(2026, 12, 2, 23, 59, 59, 125000), 44))
    out = BytesIO()
    book.save(out)
    filtered = preview("营收.xlsx", out.getvalue(), months=3)
    assert filtered["rows"] == [["2026-12-02 23:59:59.125000", "44"]]
    assert filtered["filter_note"].startswith("2026-10 至 2026-12")


@pytest.mark.parametrize("suffix", ["csv", "xlsx"])
@pytest.mark.parametrize(("first_header", "far_header", "error"), [
    ("日期", "timestamp", "没有唯一明确的日期列"),
    ("业务编号", "timestamp", "日期列超出预览的前 20 列"),
    ("日期", "说明", None),
])
def test_month_filter_considers_full_header_without_widening_preview(
    tmp_path, vault, monkeypatch, suffix, first_header, far_header, error,
):
    import csv
    from io import StringIO
    from yunyi_core.service import Service

    # Two date columns lead to opposite rows for a one-month filter.
    rows = [
        [first_header, "金额", *(f"字段{i}" for i in range(3, 23)), far_header],
        ["2026-09-01", 25, *([""] * 20), "2026-12-01"],
        ["2026-12-01", 44, *([""] * 20), "2026-09-01"],
    ]
    if suffix == "csv":
        out = StringIO(newline="")
        csv.writer(out).writerows(rows)
        raw = out.getvalue().encode()
    else:
        book = Workbook()
        for row in rows:
            book.active.append(row)
        out = BytesIO()
        book.save(out)
        raw = out.getvalue()

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    with harness(tmp_path, vault) as (app, provider):
        ref = app.resources.register(raw, f"财务原表.{suffix}")
        with app.store.connect() as db:
            old = message(db, "云仪", "已有原表")
        app.resources.attach(old, ref["id"])
        args = {"id": ref["id"], "version": ref["version"]}
        if error is not None:
            with pytest.raises(UserError, match=error):
                app.handlers["resource.preview_table"](**args, months=1)
        else:
            filtered = app.handlers["resource.preview_table"](**args, months=1)
            assert [row[1] for row in filtered["rows"]] == ["44"]
            assert filtered["truncated"] and len(filtered["columns"]) == 20
        origin = app.handlers["resource.preview_table"](**args)
        assert [row[1] for row in origin["rows"]] == ["25", "44"]
        assert origin["truncated"] and len(origin["columns"]) == 20
        assert app.resources.read(ref["id"], ref["version"]) == raw
        assert not provider.requests


def test_registered_csv_month_filter_accepts_offsets_without_changing_source_month(tmp_path, vault):
    from yunyi_core.service import Service

    rows = [
        ["2026-03-31T23:59:00-05:00", "9"],  # April in UTC, March in the original table.
        ["2026-04-01T00:05:00+08:00", "3"],  # March in UTC, April in the original table.
        ["2026-04-01T00:05:00Z", "4"],
    ]
    raw = ("日期,实绩\n" + "".join(",".join(row) + "\n" for row in rows)).encode()
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        ref = app.resources.register(raw, "每月实绩.csv")
        with app.store.connect() as db:
            original = message(db, "云仪", "已有原表")
        app.resources.attach(original, ref["id"])
        args = {"id": ref["id"], "version": ref["version"]}
        assert app.handlers["resource.preview_table"](**args)["rows"] == rows
        filtered = app.handlers["resource.preview_table"](**args, months=1)
        assert filtered["rows"] == rows[1:]
        assert filtered["filter_note"].startswith("2026-04 至 2026-04")
        assert app.resources.read(ref["id"], ref["version"]) == raw
    finally:
        app.close()


@pytest.mark.parametrize("suffix", ["csv", "xlsx"])
def test_registered_table_marks_clipped_cell_without_changing_original(tmp_path, vault, suffix):
    import csv
    from io import StringIO
    from yunyi_core.service import Service

    exact = "甲" * 496 + "要点完整"
    clipped_heading = "列" * 500 + "末尾"
    clipped = "乙" * 500 + "：这段适用特殊条款，不能当成完整原文"
    values = [[clipped_heading, "金额"], [exact, 9], [clipped, 8]]
    if suffix == "csv":
        stream = StringIO(newline="")
        csv.writer(stream).writerows(values)
        raw = stream.getvalue().encode()
    else:
        book = Workbook()
        for row in values:
            book.active.append(row)
        stream = BytesIO()
        book.save(stream)
        raw = stream.getvalue()

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    try:
        ref = app.resources.register(raw, f"原资料.{suffix}")
        with app.store.connect() as db:
            old = message(db, "云仪", "已有原表")
        app.resources.attach(old, ref["id"])
        args = {"id": ref["id"], "version": ref["version"]}
        table = app.handlers["resource.preview_table"](**args)
        assert len(exact) == 500
        assert table["rows"][0] == [exact, "9"]
        assert table["rows"][1] == ["乙" * 499 + "…", "8"]
        assert table["columns"] == ["列" * 499 + "…", "金额"]
        assert not table["truncated"]  # Row/column cap still has its own notice.
        assert app.resources.read(ref["id"], ref["version"]) == raw
    finally:
        app.close()
