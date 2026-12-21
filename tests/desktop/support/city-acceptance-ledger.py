"""Merge independent numbered city drill receipts without upgrading partial evidence."""
import argparse
from collections import Counter
import json
from pathlib import Path


def merge(paths, browser):
    cases = {}
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            record = json.loads(line)
            number = record["id"]
            if number in cases:
                raise ValueError(f"重复编号：{number}")
            cases[number] = {"reference": record}
    if set(cases) != set(range(1, 121)):
        raise ValueError(f"编号范围不完整：{sorted(set(range(1,121)) - cases.keys())}")
    for line in browser.read_text(encoding="utf-8").splitlines():
        if line.startswith("CITY_BROWSER "):
            receipt = json.loads(line.split(" ",1)[1])
            case = cases[receipt["id"]]
            if "browser" in case:
                raise ValueError(f"编号存在多条浏览器证据：{receipt['id']}")
            case["browser"] = receipt
    for case in cases.values():
        statuses = {evidence["status"] for evidence in case.values()}
        if "fail" in statuses:
            case["status"] = "fail"
        elif case.get("browser", {}).get("status") == "pass":
            case["status"] = "pass"
        elif statuses.intersection({"partial", "pass"}):
            case["status"] = "partial"
        else:
            case["status"] = "not_run"
    return cases


def text(value):
    if not isinstance(value,str):
        value=json.dumps(value,ensure_ascii=False,allow_nan=False)
    return value.replace("|","／").replace("\n"," ")


def render(cases):
    counts=Counter(case["status"] for case in cases.values())
    lines=[
        "# 海岚市演练 001–120 验收台账", "",
        f"**真实界面通过 {counts['pass']}，部分覆盖 {counts['partial']}，未验 {counts['not_run']}，失败 {counts['fail']}。**", "",
        "每项均登记预期及观察结果。只有具体步骤的条件由真实桌面构建、Chromium 和核心共同观察到才记为通过。合成业务数据的独立核算、数据库参考脚本、通用回归均不折算成整步通过。", "",
        "所有城市、事件、人口、交通、安置、热线资料都是合成。实际产品未新增城市专用模块，不连接真实公共设施、不派车、不发布警报、不付款。原定 120 步中的真实地理地图、多人角色及附件隔离、真实城市互联不以夹具替代。", "",
        "## 已复现并修复", "",
        "生产核心先前会接受并保存注册能力提交的错误行（例：结构化结果字段是协议不接受的 null），并生成导出。真实桌面会拒绝包含该快照的整条时间线。现在保存和导出之前按现行协议校验；错误版本单独标明失败，无导出，先前原件、其他版本和时间线仍可读。参考验证和新的浏览器步骤都覆盖了这个改动。", "",
        "## 复跑", "",
        "```sh", "mkdir -p .cache",
        "npm run build",
        "npm run test:e2e:browser -- city-review > .cache/city-browser.log",
        "python tests/desktop/support/city-basics-check.py --out .cache/city-basics.jsonl",
        "python tests/desktop/support/city-response-check.py --out .cache/city-response.jsonl",
        "python tests/desktop/support/city-recovery-check.py > .cache/city-recovery.jsonl",
        "python tests/desktop/support/city-acceptance-ledger.py .cache/city-basics.jsonl .cache/city-response.jsonl .cache/city-recovery.jsonl --browser .cache/city-browser.log --out .cache/city-drill-acceptance.md",
        "```", "",
        "Python 使用安装了 yunyi-core 及开发依赖的解释器，或把 packages/core/src 加入 PYTHONPATH。只在真实浏览器套件退出为零后才把其回执合入台账。", "",
        "## 逐项结果", "",
        "| 编号 | 预期 | 实测与边界 | 状态 |", "| --- | --- | --- | --- |",
    ]
    labels={"pass":"通过","partial":"部分","not_run":"未验","fail":"失败"}
    for number,case in sorted(cases.items()):
        ref=case["reference"]
        observations=f"{text(ref['observed'])}〔{text(ref['layer'])}〕"
        if "browser" in case:
            observations+=f"；实际页面：{text(case['browser']['observed'])}"
        lines.append(f"| {number:03} | {text(ref['expected'])} | {observations} | {labels[case['status']]} |")
    return "\n".join(lines)+"\n"


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("files", nargs=3, type=Path)
    parser.add_argument("--browser", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args=parser.parse_args()
    args.out.write_text(render(merge(args.files,args.browser)),encoding="utf-8")
