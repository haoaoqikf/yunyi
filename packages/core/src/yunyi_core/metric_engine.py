"""Deterministic computations over period-keyed observations, without model numbers."""
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP, localcontext
from math import isfinite
import re
from types import MappingProxyType
from typing import Literal

Frequency = Literal["year", "quarter", "month"]
Comparison = Literal["yoy", "mom", "qoq", "previous"]
Value = Decimal | int | str | None

_SHAPES = {
    "year": (r"([0-9]{4})", 1),
    "quarter": (r"([0-9]{4})-Q([1-4])", 4),
    "month": (r"([0-9]{4})-(0[1-9]|1[0-2])", 12),
}


def _period_index(period: str, frequency: Frequency) -> int:
    pattern, count = _SHAPES[frequency]
    match = re.fullmatch(pattern, period)
    if match is None or int(match[1]) == 0:
        raise ValueError(f"invalid {frequency} period: {period!r}")
    return (int(match[1]) - 1) * count + (int(match[2]) - 1 if match.lastindex == 2 else 0)


def _period_label(index: int, frequency: Frequency) -> str | None:
    if index < 0:
        return None
    year, slot = divmod(index, _SHAPES[frequency][1])
    if frequency == "month":
        return f"{year + 1:04d}-{slot + 1:02d}"
    if frequency == "quarter":
        return f"{year + 1:04d}-Q{slot + 1}"
    return f"{year + 1:04d}"


@dataclass(frozen=True)
class MetricSeries:
    values: Mapping[str, Value]
    unit: str
    source: str
    frequency: Frequency
    series_id: str = ""
    basis: str = ""  # comparable business measure; separate from display unit
    published_annual_growth: bool = False

    def __post_init__(self):
        if self.frequency not in _SHAPES or not self.unit.strip() or not self.source.strip():
            raise ValueError("frequency, unit, and source are required")
        data = {}
        for period, raw in self.values.items():
            _period_index(period, self.frequency)
            if raw is not None and type(raw) not in (Decimal, int, str):
                raise ValueError("use Decimal, integer, decimal string or None for observations")
            try:
                value = Decimal(raw) if raw is not None else None
            except ArithmeticError as exc:
                raise ValueError("invalid observation") from exc
            if value is not None and not value.is_finite():
                raise ValueError("observation must be finite")
            data[period] = value
        object.__setattr__(self, "values", MappingProxyType(data))


@dataclass(frozen=True)
class MetricInput:
    source: str
    series_id: str
    period: str | None
    value: Decimal | None
    unit: str


@dataclass(frozen=True)
class MetricResult:
    period: str
    value: Decimal | None
    unit: str
    operation: str
    inputs: tuple[MetricInput, ...]
    reason: Literal["missing", "zero_base"] | None = None


def _input(series: MetricSeries, period: str | None) -> MetricInput:
    return MetricInput(series.source, series.series_id, period,
                       series.values.get(period) if period is not None else None, series.unit)


def _same_measurement(series: Sequence[MetricSeries]) -> None:
    if not series:
        raise ValueError("at least one series is required")
    if len({(item.unit, item.frequency, item.basis) for item in series}) != 1:
        raise ValueError("metric units, frequencies and measurement bases must match")


def metric_value(series: MetricSeries, period: str) -> MetricResult:
    _period_index(period, series.frequency)
    observation = _input(series, period)
    return MetricResult(period, observation.value, series.unit, "level", (observation,),
                        "missing" if observation.value is None else None)


def derive_change(series: MetricSeries, period: str, comparison: Comparison = "yoy") -> MetricResult:
    index = _period_index(period, series.frequency)
    if comparison == "yoy":
        offset = _SHAPES[series.frequency][1]
    elif comparison == "previous" or (comparison == "mom" and series.frequency == "month") or (
        comparison == "qoq" and series.frequency == "quarter"
    ):
        offset = 1
    else:
        raise ValueError("comparison is incompatible with frequency")
    return _ratio(series, series, period, _period_label(index - offset, series.frequency), comparison)


def derive_share(numerator: MetricSeries, denominator: MetricSeries, period: str) -> MetricResult:
    _same_measurement((numerator, denominator))
    _period_index(period, numerator.frequency)
    return _ratio(numerator, denominator, period, period, "share")


def _ratio(numerator: MetricSeries, denominator: MetricSeries, period: str,
           base_period: str | None, operation: str) -> MetricResult:
    top, base = _input(numerator, period), _input(denominator, base_period)
    value, reason = None, None
    if top.value is None or base.value is None:
        reason = "missing"
    elif base.value == 0:
        reason = "zero_base"
    else:
        with localcontext() as context:
            context.prec = 50
            value = (top.value / base.value - (0 if operation == "share" else 1)) * 100
    return MetricResult(period, value, "%", operation, (top, base), reason)


def derive_sum(series: Sequence[MetricSeries], period: str) -> MetricResult:
    _same_measurement(series)
    _period_index(period, series[0].frequency)
    inputs = tuple(_input(item, period) for item in series)
    has_missing = any(item.value is None for item in inputs)
    with localcontext() as context:
        context.prec = 50
        value = None if has_missing else sum((item.value for item in inputs), Decimal(0))
    return MetricResult(period, value, series[0].unit, "sum", inputs, "missing" if has_missing else None)


def display_value(result: MetricResult, scale: int = 1, precision: int | None = None) -> float | None:
    """Translate to a finite JSON number only after the exact-input computation."""
    if scale <= 0 or (precision is not None and not 0 <= precision <= 12):
        raise ValueError("invalid display scale or precision")
    if result.value is None:
        return None
    with localcontext() as context:
        context.prec = 50
        value = result.value / Decimal(scale)
        if precision is not None:
            value = value.quantize(Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP)
    scalar = float(value)
    if not isfinite(scalar):
        raise ValueError("display value is not finite")
    return scalar
