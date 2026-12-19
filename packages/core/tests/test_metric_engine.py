from decimal import Decimal

import pytest

from yunyi_core.metric_engine import MetricSeries, derive_change, derive_share, derive_sum, display_value, metric_value


def series(values, frequency="year", unit="USD", source="official-a", basis="income"):
    return MetricSeries(values, unit, source, frequency, series_id=source, basis=basis)


@pytest.mark.parametrize(("frequency", "comparison", "current", "previous"), [
    ("year", "yoy", "2023", "2022"),
    ("quarter", "yoy", "2023-Q1", "2022-Q1"),
    ("quarter", "qoq", "2023-Q1", "2022-Q4"),
    ("month", "yoy", "2023-01", "2022-01"),
    ("month", "mom", "2023-01", "2022-12"),
])
def test_changes_use_matching_period_and_observations(frequency, comparison, current, previous):
    base = series({previous: "150", current: "200"}, frequency)
    result = derive_change(base, current, comparison)
    assert [entry.period for entry in result.inputs] == [current, previous]
    assert [entry.value for entry in result.inputs] == [200, 150]
    assert [entry.source for entry in result.inputs] == ["official-a", "official-a"]
    assert result.unit == "%"
    assert display_value(result, precision=2) == 33.33


def test_missing_is_not_filled_or_bridged_and_zero_base_is_distinct():
    base = series({"2020": 5, "2022": 0, "2023": 15})
    assert derive_change(base, "2022").reason == "missing"
    assert derive_change(base, "2022").inputs[1].period == "2021"
    assert derive_change(base, "2023").reason == "zero_base"
    assert derive_change(base, "2023").value is None


def test_share_and_sum_keep_sources_and_do_not_round_inputs():
    a = series({"2024": "1.005"})
    b = series({"2024": "2.010"}, source="official-b")
    share = derive_share(a, b, "2024")
    total = derive_sum([a, b], "2024")
    assert share.value == 50 and share.unit == "%"
    assert total.value == Decimal("3.015") and total.unit == "USD"
    assert display_value(total, precision=2) == 3.02
    assert [entry.source for entry in total.inputs] == ["official-a", "official-b"]
    assert derive_sum([a, b], "2025").reason == "missing"
    assert derive_share(a, series({"2024": 0}), "2024").reason == "zero_base"
    assert display_value(metric_value(a, "2024"), scale=100, precision=4) == 0.0101


@pytest.mark.parametrize("other", [series({}, unit="CNY"), series({}, frequency="month"), series({}, basis="cost")])
def test_incompatible_observations_are_not_combined(other):
    a = series({"2024": 5})
    with pytest.raises(ValueError):
        derive_share(a, other, "2024")
    with pytest.raises(ValueError):
        derive_sum([a, other], "2024")


@pytest.mark.parametrize(("period", "raw"), [("2024-13", 1), ("2024-01", float("nan")), ("2024-01", "Infinity")])
def test_invalid_period_and_number_fail_at_boundary(period, raw):
    with pytest.raises(ValueError):
        series({period: raw}, "month")


def test_mom_only_applies_to_monthly_observations():
    with pytest.raises(ValueError):
        derive_change(series({"2023": 1}), "2023", "mom")
