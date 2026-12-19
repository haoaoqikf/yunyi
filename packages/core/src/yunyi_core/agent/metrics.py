"""Verified metric output: the model chooses references, never operands."""
import re
from decimal import Decimal, ROUND_HALF_UP, localcontext
from typing import Annotated, Literal

from pydantic import Field, StringConstraints
from pydantic_ai import ModelRetry, ToolOutput

from ..authoritative_charts import is_secondary_rate_change, parse_world_bank_series, requested_precision
from ..metric_engine import derive_change, derive_share, derive_sum, metric_value

Operation = Literal["yoy", "qoq", "mom", "previous", "share", "sum"]
_LABELS = {"yoy": "同比", "qoq": "季度环比", "mom": "月度环比", "previous": "较上期",
           "share": "占比", "sum": "合计"}
_PATTERNS = {"yoy": r"同比|\byoy\b", "qoq": r"季度环比|\bqoq\b",
             "mom": r"月度环比|\bmom\b", "previous": r"环比|较上期",
             "share": r"占比", "sum": r"合计|求和"}
Source = Annotated[str, StringConstraints(min_length=1, max_length=512)]


def requested_operations(text):
    result = {key for key, pattern in _PATTERNS.items() if re.search(pattern, text, re.I)}
    if result & {"mom", "qoq"}:
        result.discard("previous")
    return result


def public_metric_source(text):
    # Only enable this additional output for explicit supported public sources,
    # and leave the general chat and existing chart paths unchanged.
    from ..discovery_datasets import world_bank_observations_request

    return tuple(dict.fromkeys(url for url in re.findall(r"https://[^\s<>）)。，；、]+", text)
                               if world_bank_observations_request(url)))


def _number(value, precision=None):
    if value is None:
        return "缺失"
    if precision is not None:
        with localcontext() as ctx:
            ctx.prec = 50
            value = value.quantize(Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP)
    return format(value, "f")


def calculated_metric_text(series, operation, period, precision=2):
    published = operation == "yoy" and len(series) == 1 and series[0].published_annual_growth
    match operation:
        case "yoy" if published:
            result = metric_value(series[0], period)
        case "yoy" | "mom" | "qoq" | "previous" if len(series) == 1:
            result = derive_change(series[0], period, operation)
        case "share" if len(series) == 2:
            result = derive_share(*series, period)
        case "sum" if len(series) >= 2:
            result = derive_sum(series, period)
        case _:
            raise ValueError("来源数量不符合计算方式。")
    number = _number(result.value, precision)
    reason = {"missing": "缺少所需期间的原值", "zero_base": "比较基数或分母为 0"}
    answer = f"{period} 年度数据的{_LABELS[operation]}："
    answer += f"**{number}{result.unit if result.unit == '%' else ' ' + result.unit}**。" if result.value is not None else (
        f"无法计算（{reason.get(result.reason, '数据不可用')}）。")
    evidence = "\n".join(f"- [{row.series_id} · {row.period or '无比较期'}](<{row.source}>)："
                         f"{_number(row.value)} {row.unit}" for row in result.inputs)
    basis = "官方公布值" if published else "计算依据（原值）"
    return f"{answer}\n\n{basis}：\n{evidence}"


def metric_output(turn, allowed_sources, operations, *, request=""):
    explicit_precision = requested_precision(request)

    def deliver_metric(
        operation: Operation,
        period: Annotated[str, StringConstraints(pattern=r"^\d{4}(?:-(?:Q[1-4]|0[1-9]|1[0-2]))?$")],
        sources: Annotated[list[Source], Field(min_length=1, max_length=6)],
        precision: Annotated[int, Field(ge=0, le=6)] = 2,
    ) -> str:
        """按已读取的指定公开数据计算并直接交付答案。只传原网址，不传数值。
        同比/环比传一个网址，占比依次传分子和总量网址，合计传同口径分项网址。
        用户明确要求的位数由程序应用；没有明确指示时才使用 precision。
        未取得指定来源时用文字说明，不编造数值。年度期间写四位年份。
        """
        if operation not in operations or len(set(sources)) != len(sources) or set(sources) - set(allowed_sources):
            raise ModelRetry("只能使用本轮指定的计算方式、网址和不重复的数据来源。")
        series = [parse_world_bank_series(turn.public_series.get(source)) for source in sources]
        if any(item is None for item in series):
            raise ModelRetry("指定来源还没有成功取得可核验的原值。请先读取，取不到就说明。")
        if operation == "yoy" and any(item.published_annual_growth for item in series) and is_secondary_rate_change(request):
            raise ModelRetry("来源已是年增长率，不能用直接公布值回答增速的二次变化或百分点差。")
        # Date ranges, query order and trailing slashes can name the same
        # official series. They cannot be counted as independent summands.
        if operation == "sum" and len({item.series_id for item in series}) != len(series):
            raise ModelRetry("同一个国家与指标的同一期间只能计入合计一次。只用不同分项；若没有其他分项，请说明。")
        if explicit_precision == -1:
            raise ModelRetry("本轮小数位要求冲突，请向用户确认应保留几位。")
        places = precision if explicit_precision is None else explicit_precision
        try:
            return calculated_metric_text(series, operation, period, places)
        except (ValueError, ArithmeticError) as exc:
            raise ModelRetry("计算方式与数据期间、口径或来源数量不兼容；不要猜测数据。") from exc

    return ToolOutput(deliver_metric, name="deliver_metric", max_retries=1)
