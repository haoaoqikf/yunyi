from yunyi_core.csv_workspace import exact_value_followup, initial_selection, project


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
