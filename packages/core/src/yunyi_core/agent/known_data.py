"""Conservative evidence extraction for a self-contained offline chart group."""

from decimal import Decimal
import re

_YEARS = re.compile(r"(?<![0-9])((?:19|20)[0-9]{2}(?:\s*[/／]\s*(?:19|20)[0-9]{2}){1,3})\s*年")
_NUMBER = r"[+−-]?[0-9]{1,14}(?:\.[0-9]{1,8})?"
_UNIT = r"(?:万亿元|亿元|万元|亿美元|万美元|美元|元|亿人|万人|人|万件|件|万吨|吨|千克|公斤|小时|分钟|秒|千瓦时|台|单|%|％)"
_ROW = re.compile(rf"([A-Za-z\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff ]{{0,30}}?)\s*[：:=]?\s*"
                  rf"({_NUMBER}(?:\s*[/／]\s*{_NUMBER}){{1,3}})\s*({_UNIT})")
_OTHER_WORK = re.compile(
    r"https?://|附件|文件|网页|上次|之前|历史|工作台|提醒|后台|下载|导出|保存|发送|邮件|终端|"
    r"脚本|执行|权限|授权|编辑|写入|搜索|查询|查证|补充资料|实际数据|预测|计算|同比|环比|增速|利润率|比率|复合增长|表格"
)
_ONLY_SUPPLIED = re.compile(r"^\s*(?:请\s*)?(?:只|仅)用(?:下面|以下|我给的|本轮提供的)(?:虚构)?(?:材料|数据)")


def known_data(text: str) -> tuple[tuple[str, ...], dict[str, tuple[str, tuple[int | float, ...]]]] | None:
    if len(text) > 1800 or not _ONLY_SUPPLIED.search(text) or _OTHER_WORK.search(text):
        return None
    years = list(_YEARS.finditer(text))
    if len(years) != 1:
        return None
    categories = tuple(re.split(r"\s*[/／]\s*", years[0][1]))
    if list(categories) != sorted(set(categories)):
        return None
    clause, *tail = re.split(r"[。！？!?；;]", text[years[0].end():], maxsplit=1)
    if re.search(rf"{_NUMBER}\s*[/／]\s*{_NUMBER}(?:\s*[/／]\s*{_NUMBER}){{0,2}}\s*{_UNIT}",
                 text[:years[0].start()] + " " + " ".join(tail)):
        return None
    clause = clause.strip(" ，,：:\n")
    rows = re.split(r"\s*[，,、\n]\s*", clause)
    if len(rows) != 3:
        return None
    evidence = {}
    for raw in rows:
        match = _ROW.fullmatch(raw)
        if match is None:
            return None
        label, sequence, unit = match.groups()
        label = label.strip()
        original = [Decimal(token.strip().replace("−", "-")) for token in re.split(r"[/／]", sequence)]
        values = tuple(int(value) if value == value.to_integral_value() else float(value) for value in original)
        if (label in evidence or len(values) != len(categories)
                or any(abs(value) >= 2**53 or Decimal(str(value)) != exact for value, exact in zip(values, original))):
            return None
        evidence[label] = (unit.replace("％", "%"), values)
    return categories, evidence
