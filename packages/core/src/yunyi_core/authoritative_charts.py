"""Project supported public observations into chart values without model arithmetic."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import re

from .discovery_datasets import world_bank_observations_request
from .metric_engine import MetricSeries, derive_change, display_value, metric_value

_PRECISION = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6}
_USD_SCALES = {"美元": 1, "万美元": 10**4, "百万美元": 10**6, "亿美元": 10**8, "十亿美元": 10**9, "万亿美元": 10**12}
_GROWTH = re.compile(r"同比|增长率|增速|year.over.year|\byoy\b", re.I)
_PUBLISHED_ANNUAL_GROWTH = re.compile(r"\bgrowth\s*\(annual\s*%\)\s*$", re.I)
_RATE_TRANSFORM = re.compile(
    r"(?:增速|增长率)\s*(?:的\s*)?(?:同比|环比|增幅|差额)|百分点"
    r"|(?:通胀率|通货膨胀率)\s*(?:的\s*)?(?:同比|环比)\s*(?:变化|增幅|增速|增长率)",
    re.I,
)
_PUBLISHED_RATE_LABELS = {"FP.CPI.TOTL.ZG": "inflation, consumer prices (annual %)"}
_NUMBER = r"[-+]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?"
_LINE = re.compile(r"(?P<label>.+) \[(?P<indicator>[A-Z0-9.]+)\] \| (?P<country>[A-Z]{3}) (?P<year>[0-9]{4}): (?P<value>" + _NUMBER + r")")


def requested_precision(request):
    """Return the requested decimal places; None for default, -1 for a conflict."""
    options = re.findall(r"(?:四舍五入到|小数点后|保留)\s*(?:小数点后\s*)?([0-6零一二两三四五六])\s*位", request)
    precisions = {int(part) if part.isascii() else _PRECISION[part] for part in options}
    return next(iter(precisions), None) if len(precisions) <= 1 else -1


def is_secondary_rate_change(text):
    return _RATE_TRANSFORM.search(text) is not None


def _parse_world_bank(fetch):
    if not isinstance(fetch, dict) or not isinstance(fetch.get("url"), str) or not isinstance(fetch.get("content"), str):
        return None
    target = world_bank_observations_request(fetch["url"])
    if target is None:
        return None
    indicator, country, start, end = target
    rows = {}
    labels = set()
    try:
        for line in fetch["content"].splitlines():
            match = _LINE.fullmatch(line)
            if not match or (match["indicator"], match["country"]) != (indicator, country):
                return None
            year, value = int(match["year"]), Decimal(match["value"])
            if year in rows or not start <= year <= end or not value.is_finite():
                return None
            rows[year] = value
            labels.add(match["label"])
    except (InvalidOperation, ValueError, TypeError):
        return None
    if not rows or len(labels) != 1:
        return None
    origin_label = labels.pop()
    usd = bool(re.search(r"US\$|\bUSD\b|美元", origin_label, re.I))
    observations = MetricSeries(
        {f"{period:04d}": value for period, value in rows.items()},
        "USD" if usd else "%" if "%" in origin_label else origin_label,
        fetch["url"], "year", series_id=f"{country}:{indicator}", basis=indicator,
        published_annual_growth=(bool(_PUBLISHED_ANNUAL_GROWTH.search(origin_label))
                                 or _PUBLISHED_RATE_LABELS.get(indicator) == origin_label.casefold()),
    )
    return target, origin_label, observations


def parse_world_bank_series(fetch) -> MetricSeries | None:
    """Consume only data previously validated by the registered public reader."""
    parsed = _parse_world_bank(fetch)
    return parsed[2] if parsed else None


def verified_chart_values(request, fetch, output_charts):
    """Project annual values and year-over-year growth from verified observations."""
    parsed = _parse_world_bank(fetch)
    precision = requested_precision(request)
    if parsed is None or precision == -1 or not output_charts:
        return None
    (_, _, start, end), origin_label, observations = parsed
    usd = observations.unit == "USD"
    published_annual_growth = observations.published_annual_growth
    per_capita = bool(re.search(r"per capita|人均", origin_label, re.I))
    result = []
    for node in output_charts:
        series = node.get("series", [])
        if len(series) != 1:
            return None
        unit = node["y"].get("unit", "").strip()
        growth = bool(_GROWTH.search(node["title"]))
        # No implicit alternate metric (mean, sum, adjusted price or MoM).
        if re.search(r"累计|平均|环比|实际增量|差额|预测", node["title"]):
            return None
        if ("人均" in node["title"] and not per_capita
                or per_capita and re.search(r"总量|总额", node["title"])):
            return None
        if not unit:
            # The provider may leave a valid axis unit blank. A computed rate
            # has a known unit; a level inherits only a verified source unit.
            unit = "%" if growth or observations.unit == "%" else "美元" if usd else ""
        if growth and (not _GROWTH.search(request) or unit not in {"%", "％", "百分比"}):
            return None
        # A published annual growth rate is already a period comparison.
        # Never replace it with a percentage change of that percentage.
        if published_annual_growth and (is_secondary_rate_change(request) or is_secondary_rate_change(node["title"])):
            return None
        if not growth and unit and not (
            usd and unit in _USD_SCALES or unit in {"%", "％"} and "%" in origin_label
        ):
            return None
        values = []
        seen_years = set()
        for label in node["categories"]:
            if not re.fullmatch(r"[0-9]{4}年?", label):
                return None
            year = int(label[:4])
            if year in seen_years or not start <= year <= end:
                return None
            seen_years.add(year)
            period = str(year)
            metric = (derive_change(observations, period, "yoy")
                      if growth and not published_annual_growth else metric_value(observations, period))
            scale = _USD_SCALES.get(unit, 1) if not growth and usd else 1
            try:
                scalar = display_value(metric, scale=scale, precision=precision)
            except (ArithmeticError, ValueError):
                return None
            values.append(scalar)
        if sum(value is not None for value in values) < 2:
            return None
        checked = deepcopy(node)
        checked["y"]["unit"] = unit
        checked["series"][0]["values"] = values
        result.append(checked)
    return result
