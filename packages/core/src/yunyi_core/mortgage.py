"""房贷试算的固定计算口径与面板组装。"""

import re

from .components import normalized_component


def default_mortgage_question(text):
    return bool(re.fullmatch(
        r"(?:请|帮我)?(?:讲解|解释|介绍)?(?:一下)?(?:如何|怎么|怎样)计算房贷[。？！?!]?",
        text.strip(),
    ))


def mortgage_presentation(principal=100, rate=3, years=30):
    """本金以万元输入，百分数转月利率；年末采样仍按已还月数计算。"""
    state = [
        {"name": name, "kind": "number", "label": label, "unit": unit,
         "min": low, "max": high, "step": step, "default": value}
        for name, label, unit, low, high, step, value in (
            ("principal", "贷款本金", "万元", 0.01, 5000, 0.01, principal),
            ("rate", "年利率", "%", 0, 20, 0.01, rate),
            ("years", "贷款期限", "年", 1, 50, 1, years),
        )
    ]
    computed = [
        {"name": name, "expr": expr}
        for name, expr in (
            ("amount", "principal * 10000"),
            ("i", "rate / 1200"),
            ("n", "years * 12"),
            ("factor", "(1 + i) ^ n"),
            ("payment", "if(i == 0, amount / n, amount * i * factor / (factor - 1))"),
            ("interest", "payment * n - amount"),
            ("first", "amount / n + amount * i"),
            ("last", "amount / n * (1 + i)"),
            ("equal_interest", "amount * i * (n + 1) / 2"),
        )
    ]
    balance = "if(i == 0, amount * (1 - year / years), amount * (factor - (1 + i) ^ (year * 12)) / (factor - 1))"
    series = [
        {"label": label, "values": {"each": "year", "from": 0, "to": {"expr": "years"}, "step": 1, "expr": expr}}
        for label, expr in (
            ("剩余本金", balance),
            ("累计已付利息", f"max(0, payment * year * 12 - amount + ({balance}))"),
        )
    ]
    panel = normalized_component({
        "type": "panel", "title": "房贷试算", "state": state, "computed": computed,
        "layout": {"type": "vstack", "children": [
            {"type": "row", "children": [{"type": "slider", "bind": entry["name"]} for entry in state]},
            {"type": "grid", "columns": 2, "children": [
                {"type": "metric", "label": label, "value": {"expr": name}, "unit": "元"}
                for label, name in (
                    ("等额本息月供", "payment"), ("等额本息总利息", "interest"),
                    ("等额本金首月月供", "first"), ("等额本金末月月供", "last"),
                    ("等额本金总利息", "equal_interest"),
                )
            ]},
            {"type": "chart", "kind": "line", "title": "等额本息还款进度", "x": {"label": "已还年数"},
             "y": {"label": "金额", "unit": "元"}, "series": series, "select": "point"},
        ]},
        "note": "按固定年利率、按月还款估算。曲线以年为采样间隔，未计入提前还款及额外费用。",
    })
    if panel is None:
        raise ValueError("房贷试算参数或面板不符合约定")
    expected = [entry["name"] for entry in state]
    if [entry["name"] for entry in panel["state"]] != expected or len(panel["layout"]["children"]) != 3:
        raise ValueError("房贷试算面板缺少参数或曲线")
    body = (
        "先用年利率除以 12 得到月利率，再用贷款年数乘以 12 得到总期数。"
        "每月先按剩余本金计息，其余还款用来偿还本金。\n\n"
        "- **等额本息**每月还款相同。月供为 `P × i × (1+i)^N ÷ [(1+i)^N − 1]`。\n"
        "- **等额本金**每月偿还 `P ÷ N` 的本金，利息随余额下降，所以月供逐月减少。\n\n"
        "其中 P 是贷款本金，i 是月利率，N 是总期数。零利率时，两种方式都按本金除以期数还款。"
    )
    return body, [{**panel, "after": len(body)}]
