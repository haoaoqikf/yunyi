from hashlib import sha256

from yunyi_core.csv_workspace import initial_selection, project


def calculate(raw, **selection):
    original = raw.encode()
    source = {
        "suffix": ".csv",
        "resource": {"id": "fixture", "version": 1, "name": "销售.csv"},
        "sha256": sha256(original).hexdigest(),
    }
    return project([source], {**initial_selection(""), **selection}, lambda _resource: original)


def test_csv_grouped_numbers_calculate_exactly_and_retain_evidence():
    result = calculate('地区,金额\n甲,"−1,234.50"\n甲,"2,000.25"\n乙,0\n', group="地区", value="金额")
    assert [r["values"]["value"] for r in result["rows"]] == ["765.75", "0"]
    assert "−1,234.50" in result["rows"][0]["evidence"][0]["excerpt"]
    rejected = calculate('地区,金额\n甲,"12,34.56"\n', group="地区", value="金额")
    assert rejected["status"] == "failed"


def test_csv_complete_target_total_zero_explains_why_no_ratio():
    result = calculate("地区,实绩,目标\n甲,5,1\n乙,3,-1\n", group="地区", value="实绩", target="目标")
    assert "目标合计：0" in result["summary"]
    assert "对照合计为零，不计算比值。" in result["summary"]
    assert "比值：" not in result["summary"]


def test_csv_target_only_chart_keeps_actual_missing_and_target_zero():
    result = calculate("地区,实绩,目标\n甲,,0\n乙,,12\n", group="地区", value="实绩", target="目标")
    assert [row["values"]["value"] for row in result["rows"]] == ["—", "—"]
    assert [series["values"] for series in result["visual"]["layout"]["series"]] == [[None, None], [0, 12]]
    assert len(result["visualEvidence"]) == 2


def test_leading_blank_lines_and_row_separators_preserve_csv_physical_lines():
    from yunyi_core.table_preview import preview

    raw = '\n\n地区,金额\n\n甲,2\n乙,0\n\n'
    result = calculate(raw)
    assert [row["key"] for row in result["rows"]] == ["line_5", "line_6"]
    assert result["rows"][0]["evidence"][0]["locator"] == "CSV 第 5 行"
    view = preview("销售.csv", raw.encode())
    assert view["columns"] == ["地区", "金额"]
    assert view["rows"] == [["甲", "2"], ["乙", "0"]]
    assert view["source_rows"] == [5, 6]
