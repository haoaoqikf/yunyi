import pytest

from yunyi_core.errors import UserError
from yunyi_core.csv_workspace import exact_value_followup, initial_selection, project


def test_csv_workbench_distinguishes_empty_group_from_literal_placeholder(tmp_path, vault):
    from base64 import b64encode
    from hashlib import sha256

    from yunyi_core.service import Service

    raw = "地区,实绩\n,2\n（空白）,12\n（空白单元格）,20\n".encode()
    options = {**initial_selection(""), "group": "地区", "value": "实绩"}
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        opened = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "groups.csv", "content_base64": b64encode(raw).decode()},
        ])
        workspace_id = opened["structured"]
        original = _wait_for_workspace(app.supply_analyses, workspace_id)

        def update(version, payload):
            app.handlers["structured.action"](id=workspace_id, version=version, action="csv_view", payload=payload)
            current = _wait_for_workspace(app.supply_analyses, workspace_id)
            return app.handlers["structured.get"](id=workspace_id, version=current["version"])["structuredAnalyses"][0]

        saved = update(original["version"], options)
        rows = saved["rows"]
        labels = [row["values"]["group"] for row in rows]
        assert len(set(labels)) == 3
        assert labels[1:] == ["（空白）", "（空白单元格）"]
        assert labels[0].startswith("（空白单元格")
        assert [row["values"]["value"] for row in rows] == ["2", "12", "20"]
        plot = saved["visual"]["layout"]
        assert plot["categories"] == labels
        assert plot["series"][0]["values"] == [2, 12, 20]
        assert [point["rowKey"] for point in saved["visualEvidence"]] == [row["key"] for row in rows]
        assert [row["evidence"][0]["locator"] for row in rows] == [f"CSV 第 {i} 行" for i in (2, 3, 4)]
        assert all(row["evidence"][0]["sha256"] == sha256(raw).hexdigest() for row in rows)
        empty = update(saved["version"], {**options, "filter": "地区", "equals": ""})
        assert [row["key"] for row in empty["rows"]] == [rows[0]["key"]]
        assert empty["rows"][0]["values"]["value"] == "2"
        literal = update(empty["version"], {**options, "filter": "地区", "equals": "（空白）"})
        assert [row["key"] for row in literal["rows"]] == [rows[1]["key"]]
        assert literal["rows"][0]["values"]["value"] == "12"
    finally:
        app.close()

def test_csv_workbench_distinguishes_equal_clipped_source_categories(tmp_path, vault):
    from base64 import b64encode
    from hashlib import sha256

    from yunyi_core.service import Service

    prefix = "甲" * 62
    duplicate_tail = "两个来源项目拥有完全相同的一长段结尾"
    groups = [prefix + "北城", prefix + "南城", prefix + "（A）" + duplicate_tail,
              prefix + "（B）" + duplicate_tail, "甲" * 59 + "…"]
    raw = ("项目,实绩\n" + "".join(f"{group},{i}\n" for i, group in enumerate(groups, 1))).encode()
    options = {**initial_selection(""), "group": "项目", "value": "实绩"}
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        opened = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "projects.csv", "content_base64": b64encode(raw).decode()},
        ])
        workspace_id = opened["structured"]
        original = _wait_for_workspace(app.supply_analyses, workspace_id)

        def update(version, payload):
            app.handlers["structured.action"](id=workspace_id, version=version, action="csv_view", payload=payload)
            current = _wait_for_workspace(app.supply_analyses, workspace_id)
            return app.handlers["structured.get"](id=workspace_id, version=current["version"])["structuredAnalyses"][0]

        saved = update(original["version"], options)
        rows = saved["rows"]
        labels = [row["values"]["group"] for row in rows]
        assert len(set(labels)) == 5 and all(len(label) <= 60 for label in labels)
        assert labels[0].endswith("北城") and labels[1].endswith("南城")
        assert labels[3].endswith("（1）")  # Same prefix and suffix still need distinct labels.
        assert labels[-1] == groups[-1]
        assert [row["values"]["value"] for row in rows] == ["1", "2", "3", "4", "5"]
        assert [row["key"] for row in rows] == [sha256(group.encode()).hexdigest() for group in groups]
        assert [row["evidence"][0]["locator"] for row in rows] == [f"CSV 第 {i} 行" for i in range(2, 7)]
        assert all(row["evidence"][0]["sha256"] == sha256(raw).hexdigest() for row in rows)
        assert "实绩合计：15" in saved["summary"]
        assert not saved.get("visual")  # Long source labels still follow the chart width guard.
        current = update(saved["version"], {**options, "filter": "项目", "equals": groups[3]})
        assert [row["key"] for row in current["rows"]] == [rows[3]["key"]]
        assert current["rows"][0]["values"]["value"] == "4"
    finally:
        app.close()


def test_filter_unique_value_in_current_frozen_csv():
    batch = [{"suffix": ".csv", "resource": {"id": "sample", "version": 1}}]
    read = lambda _: "地区,交接点,数额\n华东,东门,10\n华北,华东,20\n华东,南仓,28".encode()
    previous = {"_kind": "csv", "value": "数额"}
    assert exact_value_followup("只看华东", previous, batch, read) is None
    selection = exact_value_followup("仅展示「华北」。", previous, batch, read)
    assert (selection["filter"], selection["equals"], selection["value"]) == ("地区", "华北", "数额")
    assert previous == {"_kind": "csv", "value": "数额"}


def test_ordinary_question_does_not_reparse_source():
    def unexpected(_):
        raise AssertionError("ordinary questions must not reparse the CSV")
    assert exact_value_followup("为什么会有华东的记录？", {}, [], unexpected) is None


def test_group_chart_keeps_declared_measurement_zero_and_missing_distinct():
    ref = {"id": "sample", "version": 1, "name": "负荷.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    read = lambda _: "地区,负荷（兆瓦）\n华东,0\n华北,\n华南,-2.5".encode()
    options = {**initial_selection(""), "group": "地区", "value": "负荷（兆瓦）"}
    result = project(batch, options, read)
    chart = result["visual"]["layout"]
    assert chart["y"] == {"label": "负荷（兆瓦）"}
    assert chart["series"][0]["values"] == [0, None, -2.5]
    assert result["columns"][1]["label"] == chart["y"]["label"]
    assert [row["values"]["value"] for row in result["rows"]] == ["0", "—", "-2.5"]


@pytest.mark.parametrize("field", ["subtract", "target"])
def test_csv_cross_unit_arithmetic_rejected_before_projection(field):
    ref = {"id": "sample", "version": 1, "name": "重量.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    read = lambda _: "地区,重量（千克）,扣减(g)\n华东,2,500\n华北,3,100".encode()
    options = {**initial_selection(""), "group": "地区", "value": "重量（千克）", field: "扣减(g)"}
    with pytest.raises(UserError, match=r"重量（千克）.*扣减\(g\).*先统一单位"):
        project(batch, options, read)


@pytest.mark.parametrize(("header", "row", "expected"), [
    (("重量（千克）", "扣减(kg)"), "华东,2,1.5", "0.5"),
    (("重量（实际）", "扣减（计划）"), "华东,2,1.5", "0.5"),
    (("金额（万元）", "扣减（元）"), "华东,2,500", "1.95"),
])
def test_csv_compatible_units_and_currency_conversion_still_work(header, row, expected):
    ref = {"id": "sample", "version": 1, "name": "单位.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    read = lambda _: (",".join(("地区", *header)) + "\n" + row).encode()
    options = {**initial_selection(""), "group": "地区", "value": header[0], "subtract": header[1]}
    assert project(batch, options, read)["rows"][0]["values"]["value"] == expected


@pytest.mark.parametrize("bucket", ["", "5"])
def test_csv_evidence_cites_the_only_contributing_row_past_preview_limit(bucket):
    ref = {"id": "sample", "version": 1, "name": "样本.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    group = "2026-01-01T00:00:00Z"
    raw = ("时间,数额\n" + f"{group},\n" * 20 + f"{group},75\n").encode()
    result = project(batch, {"group": "时间", "value": "数额", "bucket": bucket}, lambda _: raw)
    row = result["rows"][0]
    assert (row["values"]["value"], row["values"]["count"]) == ("75", "1")
    assert [source["locator"] for source in row["evidence"]] == ["CSV 第 22 行"]
    assert "数额：75" in row["evidence"][0]["excerpt"]


def test_csv_evidence_covers_both_actual_and_target_when_either_is_sparse():
    ref = {"id": "sample", "version": 1, "name": "样本.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    raw = ("组,实际,目标\n" + "A,1,\n" * 20 + "A,,6\n" + "B,,2\n" * 20 + "B,0,\n").encode()
    result = project(batch, {"group": "组", "value": "实际", "target": "目标"}, lambda _: raw)
    for row, physical_line in zip(result["rows"], (22, 43), strict=True):
        assert len(row["evidence"]) == 20
        assert row["evidence"][-1]["locator"] == f"CSV 第 {physical_line} 行"
    assert "实际：0" in result["rows"][1]["evidence"][-1]["excerpt"]


def _wait_for_workspace(service, workspace_id, status="complete"):
    from time import monotonic, sleep

    deadline = monotonic() + 5
    while True:
        snapshot = service.get(workspace_id)["structuredAnalyses"][0]
        if snapshot["status"] != "loading" or monotonic() >= deadline:
            assert snapshot["status"] == status, snapshot["summary"]
            return snapshot
        sleep(0.01)


def test_csv_upload_action_and_saved_snapshot_keep_auditable_aggregate(store):
    from base64 import b64encode
    from hashlib import sha256
    from yunyi_core.execution_trust import ExecutionTrust
    from yunyi_core.resources import Resources
    from yunyi_core.supply_analysis import SupplyAnalyses

    service = SupplyAnalyses(store, Resources(store), ExecutionTrust(store), lambda *_: None)
    raw = ("组,数额\n" + "A,\n" * 20 + "A,75\n").encode()

    try:
        opened = service.from_chat("打开 CSV 工作台", files=[
            {"name": "样本.csv", "content_base64": b64encode(raw).decode()}])
        panel = _wait_for_workspace(service, opened["structured"])
        options = {**initial_selection(""), "group": "组", "value": "数额"}
        service.action(panel["id"], panel["version"], "csv_view", options)
        result = _wait_for_workspace(service, panel["id"])
        assert result["version"] == panel["version"] + 1
        row = result["rows"][0]
        assert row["values"]["value"] == "75"
        assert [item["locator"] for item in row["evidence"]] == ["CSV 第 22 行"]
        assert row["evidence"][0]["sha256"] == sha256(raw).hexdigest()
    finally:
        service.close()


@pytest.mark.parametrize("invalid_offset", ["+00:99", "+01:60", "-00:99"])
def test_csv_time_buckets_reject_invalid_timezone_minutes_before_grouping(invalid_offset):
    ref = {"id": "sample", "version": 1, "name": "时间采样.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    raw = ("时间,读数\n2026-01-01T00:00:00Z,10\n"
           f"2026-01-01T02:15:00{invalid_offset},90\n").encode()
    result = project(batch, {"group": "时间", "value": "读数", "bucket": "60"}, lambda _: raw)
    assert result["status"] == "failed"
    assert result["rows"] == []
    assert "第 3 行「时间」" in result["summary"]
    assert "timeCoverage" not in result


def test_csv_time_buckets_accept_valid_fractional_hour_offsets():
    ref = {"id": "sample", "version": 1, "name": "时间采样.csv"}
    batch = [{"suffix": ".csv", "resource": ref, "sha256": "0" * 64}]
    raw = ("时间,读数\n2026-01-01T08:45:00+05:45,10\n"
           "2025-12-31T23:30:00-03:30,30\n2026-01-01T03:00:00Z,20\n").encode()
    result = project(batch, {"group": "时间", "value": "读数", "bucket": "60"}, lambda _: raw)
    assert [row["values"] for row in result["rows"]] == [
        {"group": "2026-01-01 03:00Z", "value": "20", "count": "3"},
    ]
    assert result["timeCoverage"]["start"] == result["timeCoverage"]["end"] == "2026-01-01T03:00:00Z"


def test_csv_workbench_saves_row_specific_timestamp_error_instead_of_wrong_chart(store):
    from base64 import b64encode
    from yunyi_core.execution_trust import ExecutionTrust
    from yunyi_core.resources import Resources
    from yunyi_core.supply_analysis import SupplyAnalyses

    service = SupplyAnalyses(store, Resources(store), ExecutionTrust(store), lambda *_: None)
    raw = "时间,读数\n2026-01-01T00:00:00Z,10\n2026-01-01T02:15:00+00:99,90\n".encode()
    try:
        opened = service.from_chat("打开 CSV 工作台", files=[
            {"name": "时间采样.csv", "content_base64": b64encode(raw).decode()}])
        panel = _wait_for_workspace(service, opened["structured"])
        assert panel["rows"][1]["values"]["c0"] == "2026-01-01T02:15:00+00:99"
        service.action(panel["id"], panel["version"], "csv_view", {
            **initial_selection(""), "group": "时间", "value": "读数", "bucket": "60",
        })
        failed = _wait_for_workspace(service, panel["id"], "failed")
        assert failed["version"] == panel["version"] + 1
        assert "第 3 行「时间」" in failed["summary"]
        assert not failed["rows"] and not failed.get("visual")
    finally:
        service.close()


@pytest.mark.parametrize("mode", ["group", "time", "target"])
@pytest.mark.parametrize("lossy", [True, False])
def test_csv_workspace_never_draws_values_that_lose_precision(tmp_path, vault, monkeypatch, mode, lossy):
    from base64 import b64encode
    from hashlib import sha256

    from support import harness
    from yunyi_core.service import Service

    amounts = ["90000000000000.000001", "90000000000000.000002"] if lossy else ["0.1", "-2.05"]
    target = amounts if mode == "target" else ["2", "3"]
    actual = ["1", "2"] if mode == "target" else amounts
    raw = (f"时间,数额,目标\n2026-01-01T00:00:00Z,{actual[0]},{target[0]}\n"
           f"2026-01-01T01:00:00Z,{actual[1]},{target[1]}\n").encode()
    options = {**initial_selection(""), "group": "时间", "value": "数额"}
    if mode == "time":
        options["bucket"] = "60"
    if mode == "target":
        options["target"] = "目标"

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        opened = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "审计.csv", "content_base64": b64encode(raw).decode()},
        ])
        workspace_id = opened["structured"]
        panel = _wait_for_workspace(app.supply_analyses, workspace_id)
        app.handlers["structured.action"](id=workspace_id, version=panel["version"], action="csv_view", payload=options)
        updated = _wait_for_workspace(app.supply_analyses, workspace_id)
        saved = app.handlers["structured.get"](id=workspace_id, version=updated["version"])["structuredAnalyses"][0]

        amount_key = "target" if mode == "target" else "value"
        assert [row["values"][amount_key] for row in saved["rows"]] == amounts
        for index, row in enumerate(saved["rows"]):
            evidence, = row["evidence"]
            assert evidence["sha256"] == sha256(raw).hexdigest()
            assert evidence["locator"] == f"CSV 第 {index + 2} 行"
            assert amounts[index] in evidence["excerpt"]
        if lossy:
            assert not saved.get("visual") and not saved.get("visualEvidence")
            assert "图表无法保留这些数值的精度" in saved["summary"]
        else:
            chart = saved["visual"]["layout"]
            assert chart["series"][1 if mode == "target" else 0]["values"] == [0.1, -2.05]
            assert len(saved["visualEvidence"]) == 2
        assert not provider.requests


def test_csv_workbench_time_bucket_keeps_small_amounts_distinct_from_zero(tmp_path, vault):
    from base64 import b64encode
    from hashlib import sha256

    from yunyi_core.service import Service

    raw = (
        "时间,实测（元）\n"
        "2026-01-01T00:00:00Z,0.000001\n"
        "2026-01-01T00:05:00Z,0\n"
        "2026-01-01T00:10:00Z,\n"
        "2026-01-01T00:15:00Z,-0.000001\n"
        "2026-01-01T00:17:00Z,0\n"
    ).encode()
    options = {**initial_selection(""), "group": "时间", "value": "实测（元）",
               "bucket": "5", "currencyUnit": "万元"}
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        opened = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "scaled.csv", "content_base64": b64encode(raw).decode()},
        ])
        workspace_id = opened["structured"]
        original = _wait_for_workspace(app.supply_analyses, workspace_id)
        app.handlers["structured.action"](id=workspace_id, version=original["version"], action="csv_view", payload=options)
        current = _wait_for_workspace(app.supply_analyses, workspace_id)
        saved = app.handlers["structured.get"](id=workspace_id, version=current["version"])["structuredAnalyses"][0]
        assert [row["values"]["value"] for row in saved["rows"]] == [
            "0.0000000001", "0", "—", "-0.00000000005",
        ]
        assert [row["values"]["count"] for row in saved["rows"]] == ["1", "1", "0", "2"]
        plot = saved["visual"]["layout"]
        assert plot["y"]["unit"] == "万元"
        assert plot["series"][0]["values"] == [1e-10, 0, None, -5e-11]
        assert [point["rowKey"] for point in saved["visualEvidence"]] == [row["key"] for row in saved["rows"]]
        evidence = [source for row in saved["rows"] for source in row["evidence"]]
        assert [source["locator"] for source in evidence] == [f"CSV 第 {i} 行" for i in range(2, 7)]
        assert all(source["sha256"] == sha256(raw).hexdigest() for source in evidence)
    finally:
        app.close()


@pytest.mark.parametrize("timed", [False, True])
def test_csv_summary_evidence_keeps_computational_fields_before_long_notes(tmp_path, vault, monkeypatch, timed):
    from base64 import b64encode
    from hashlib import sha256

    from support import harness
    from yunyi_core.service import Service

    remarks = ",".join("先前的情况说明" * 14 for _ in range(8))
    header = ",".join(f"备注{i}" for i in range(1, 9))
    raw = (f"{header},日期,实际,扣减,目标,状态\n"
           f"{remarks},2026-01-01T00:00:00Z,12.50,2.25,15,有效\n"
           f"{remarks},2026-01-01T01:00:00Z,20,5,16,有效\n").encode()
    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        sent = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "计算依据.csv", "content_base64": b64encode(raw).decode()},
        ])
        id = sent["structured"]
        origin = _wait_for_workspace(app.supply_analyses, id)
        assert origin["rows"][0]["evidence"][0]["excerpt"].startswith("备注1：")
        options = {**initial_selection(""), "group": "日期", "value": "实际", "filter": "状态", "equals": "有效"}
        options.update({"bucket": "60"} if timed else {"subtract": "扣减", "target": "目标"})
        app.handlers["structured.action"](id=id, version=origin["version"], action="csv_view", payload=options)
        updated = _wait_for_workspace(app.supply_analyses, id)
        saved = app.handlers["structured.get"](id=id, version=updated["version"])["structuredAnalyses"][0]
        row = saved["rows"][0]
        assert row["values"]["value"] == ("12.5" if timed else "10.25")
        assert {item["rowKey"] for item in saved["visualEvidence"]} == {r["key"] for r in saved["rows"]}
        evidence, = row["evidence"]
        assert evidence["locator"] == "CSV 第 2 行" and evidence["sha256"] == sha256(raw).hexdigest()
        assert app.resources.read(evidence["resource"]["id"], evidence["resource"]["version"]) == raw
        tokens = ["日期：2026-01-01T00:00:00Z", "实际：12.50", "状态：有效"]
        if not timed:
            tokens += ["扣减：2.25", "目标：15"]
        for token in tokens:
            assert token in evidence["excerpt"], f"计算依据缺少 {token}：{evidence['excerpt']}"
        assert evidence["excerpt"].endswith("…")
        assert not provider.requests


def test_csv_workbench_large_ratio_survives_valid_mixed_currency_input(tmp_path, vault):
    from base64 import b64encode
    from hashlib import sha256

    from yunyi_core.service import Service

    raw = ("地区,实绩（万元）,计划（元）\n"
           "华东,99999999999999.999999,0.000001\n"
           + "华东,99999999999999.999999,0\n" * 10).encode()
    options = {**initial_selection(""), "group": "地区", "value": "实绩（万元）",
               "target": "计划（元）", "currencyUnit": "元"}
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        opened = app.handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "ratio.csv", "content_base64": b64encode(raw).decode()},
        ])
        workspace_id = opened["structured"]
        panel = _wait_for_workspace(app.supply_analyses, workspace_id)
        app.handlers["structured.action"](id=workspace_id, version=panel["version"], action="csv_view", payload=options)
        updated = _wait_for_workspace(app.supply_analyses, workspace_id)
        saved = app.handlers["structured.get"](id=workspace_id, version=updated["version"])["structuredAnalyses"][0]
        assert saved["status"] == "complete", saved
        assert "比值：1099999999999999999989000000%" in saved["summary"]
        row, = saved["rows"]
        assert row["values"] == {"group": "华东", "value": "10999999999999999999.89",
                                 "target": "0.000001", "count": "11"}
        assert len(row["evidence"]) == 11
        assert row["evidence"][0]["sha256"] == sha256(raw).hexdigest()
        assert row["evidence"][0]["locator"] == "CSV 第 2 行"
        assert not saved.get("visual")
    finally:
        app.close()


def test_csv_upload_replacement_respects_the_version_shown_in_workbench(tmp_path, vault):
    from base64 import b64encode
    from hashlib import sha256

    from yunyi_core.service import Service

    def upload(name, value):
        raw = f"地区,数额\n华东,{value}\n".encode()
        return [{"name": name, "content_base64": b64encode(raw).decode()}], sha256(raw).hexdigest()

    original, original_hash = upload("v1.csv", 10)
    newer, newer_hash = upload("v2.csv", 20)
    candidate, candidate_hash = upload("v3.csv", 30)
    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        send = app.handlers["chat.send"]
        workspace_id = send(text="打开 CSV 工作台", structured_files=original)["structured"]
        first = _wait_for_workspace(app.supply_analyses, workspace_id)
        sent = send(text="更新 CSV", structured_id=workspace_id, structured_version=first["version"],
                    structured_files=newer)
        assert sent["structured"] == workspace_id
        second = _wait_for_workspace(app.supply_analyses, workspace_id)
        assert second["version"] == first["version"] + 1
        assert second["rows"][0]["values"]["c1"] == "20"
        assert second["evidence"][0]["sha256"] == newer_hash

        def counts():
            with app.store.connect() as db:
                return [db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                        for table in ("message", "resource", "supply_analysis_version")]

        before = counts()
        with pytest.raises(UserError, match="工作台已更新"):
            send(text="更新 CSV", structured_id=workspace_id, structured_version=first["version"],
                 structured_files=candidate)
        assert counts() == before
        assert _wait_for_workspace(app.supply_analyses, workspace_id) == second

        assert send(text="更新 CSV", structured_id=workspace_id, structured_version=second["version"],
                    structured_files=candidate)["structured"] == workspace_id
        third = _wait_for_workspace(app.supply_analyses, workspace_id)
        assert third["version"] == second["version"] + 1
        assert third["rows"][0]["values"]["c1"] == "30"
        assert third["evidence"][0]["sha256"] == candidate_hash
        old = app.handlers["structured.get"](id=workspace_id, version=first["version"])["structuredAnalyses"][0]
        assert old["rows"][0]["values"]["c1"] == "10"
        assert old["evidence"][0]["sha256"] == original_hash
    finally:
        app.close()


def test_handoff_draft_uses_requested_csv_revision_and_its_export(tmp_path, vault):
    from base64 import b64encode

    from yunyi_core.service import Service

    app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
    app.discovery.changed = lambda: None
    try:
        handlers = app.handlers
        raw = "地区,实绩\n北区,17\n南区,41\n".encode()
        analysis = handlers["chat.send"](text="打开 CSV 工作台", structured_files=[
            {"name": "交付记录.csv", "content_base64": b64encode(raw).decode()},
        ])["structured"]
        initial = _wait_for_workspace(app.supply_analyses, analysis)
        params = {**initial_selection(""), "group": "地区", "value": "实绩"}
        handlers["structured.action"](id=analysis, version=initial["version"], action="csv_view", payload=params)
        original = _wait_for_workspace(app.supply_analyses, analysis)
        handlers["structured.action"](id=analysis, version=original["version"], action="csv_view",
                                     payload={**params, "filter": "地区", "equals": "北区"})
        latest = _wait_for_workspace(app.supply_analyses, analysis)
        assert original["version"] != latest["version"]
        assert original["summary"] != latest["summary"]
        assert original["export"] != latest["export"]

        def draft(version=None):
            params = {} if version is None else {"structured_version": version}
            return handlers["chat.send"](text="根据当前分析写交接草稿", structured_id=analysis, **params)

        historical = draft(original["version"])
        with app.store.connect() as db:
            body = db.execute("SELECT body FROM message WHERE id=?", (historical["reply_id"],)).fetchone()[0]
        assert f"第 {original['version']} 版" in body
        assert original["summary"] in body and latest["summary"] not in body
        ref, = app.resources.for_message(historical["reply_id"])
        assert (ref["id"], ref["version"]) == (original["export"]["id"], original["export"]["version"])
        assert f"resource:{ref['id']}/{ref['version']}" in body

        current = draft()
        ref, = app.resources.for_message(current["reply_id"])
        assert (ref["id"], ref["version"]) == (latest["export"]["id"], latest["export"]["version"])
        with app.store.connect() as db:
            before = db.execute("SELECT COUNT(*) FROM message").fetchone()[0]
        with pytest.raises(UserError, match="没有找到这项分析或版本"):
            draft(latest["version"] + 1)
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM message").fetchone()[0] == before
    finally:
        app.close()
