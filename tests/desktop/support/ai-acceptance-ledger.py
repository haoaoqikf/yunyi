"""Merge per-case fixture receipts and independently observed browser receipts."""
import argparse
from collections import Counter
import json
from pathlib import Path


def collect(paths, browser, reviewer=None):
    stages = {}
    for path in paths:
        for line in path.read_text(encoding="utf-8").splitlines():
            record = json.loads(line)
            key = record["id"]
            if key in stages:
                raise ValueError(f"重复的核对编号 {key}")
            stages[key] = {"id": key, "fixture": record}
    if set(stages) != set(range(1, 121)):
        raise ValueError(f"范围不全：{sorted(set(range(1, 121)) - stages.keys())}")
    for line in browser.read_text(encoding="utf-8").splitlines():
        if not line.startswith("AI_BROWSER "):
            continue
        evidence = json.loads(line.removeprefix("AI_BROWSER "))
        case = stages[evidence["id"]]
        if "browser" in case:
            raise ValueError(f"重复的浏览器编号 {evidence['id']}")
        case["browser"] = evidence
    if reviewer is not None:
        evidence = json.loads(reviewer.read_text(encoding="utf-8"))
        if evidence.get("id") != 109 or evidence.get("status") != "partial":
            raise ValueError("独立复核仅作为第 109 项部分证据")
        stages[109]["reviewer"] = evidence
    for case in stages.values():
        values = case.values()
        checks = [x for x in values if isinstance(x, dict)]
        if any(r["status"] == "fail" for r in checks):
            case["status"] = "fail"
        elif case.get("browser", {}).get("status") == "pass":
            case["status"] = "pass"
        elif any(r["status"] in ("partial", "pass") for r in checks):
            case["status"] = "partial"
        else:
            case["status"] = "not_run"
    return [stages[i] for i in range(1, 121)]


def format_value(value):
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False, allow_nan=False)
    return value.replace("|", "／").replace("\n", " ")


def markdown(cases):
    counts = Counter(row["status"] for row in cases)
    lines = [
        "# AI 产业研究台：120 项验收记录",
        "",
        f"**浏览器直接通过 {counts['pass']}、部分覆盖 {counts['partial']}、未验 {counts['not_run']}、失败 {counts['fail']}。**",
        "",
        "每个编号单独记录预期和实测结果。在测试适配器中计算正确、生产协议接受或相关组件回归通过，都不等于相应的产品操作已通过。只有该编号在产品桌面构建、实际 Chromium 和真实 Python 核心上满足原检查范围才标直接通过。",
        "",
        "所用资料、公司、项目、模型成本和估值皆为合成演练；未跑真实数据订阅、模型判断、Windows 原生版或实际交易。区域示意不是经纬度地图。图表证据只针对已登记、可明确定位的分类数据点；未验证其他图型连接的可用性。",
        "",
        "## 通用修复",
        "",
        "1. 原件的预览类型随资源版本保存。新版从 PDF 换成文本时，旧版仍使用 PDF 预览；升级对能推断的历史类型进行补齐。",
        "2. 工作台能够通过现有面板协议承载只读图表、关系图和时间线。错误可视化不阻塞同版数据与证据。已登记的分类数据点可定位同版证据。测试适配器里的投资逻辑不进入正式产品。",
        "3. 架构关系图允许同一方向的不同标签；同标签重复仍拒绝。边与标签使用稳定身份，不需要把投资、合作和供货混成一条边。",
        "4. 结构化工作台原先隐藏了核心已匹配的相关发现。现在保留既有上下文与面板互斥条件，只解除该工作台的隐藏限制。实际左栏点击只填空草稿、不覆盖已有草稿、不发送、不改变工作台版本。",
        "",
        "## 复跑",
        "",
        "用已安装云仪依赖的 Python，令 `PYTHONPATH` 包含 `packages/core/src`。构建桌面后保留四份回执；只有实际浏览器命令退出 0 后才把对应输出纳入本页。",
        "",
        "```sh",
        "mkdir -p .cache",
        "npm run build",
        "npm run test:e2e:browser -- ai-research-review > .cache/ai-browser.log",
        "python tests/desktop/support/ai-evidence-check.py .cache/ai-evidence.jsonl",
        "python tests/desktop/support/ai-economics-check.py --out .cache/ai-economics.jsonl",
        "python tests/desktop/support/ai-scenarios-check.py > .cache/ai-scenarios.jsonl",
        "python tests/desktop/support/ai-acceptance-ledger.py .cache/ai-evidence.jsonl .cache/ai-economics.jsonl .cache/ai-scenarios.jsonl --browser .cache/ai-browser.log --reviewer tests/desktop/support/ai-blind-review.json --out .cache/ai-research-acceptance.md",
        "```",
        "",
        "## 逐项结果",
        "",
        "| # | 预期（样本化） | 实测和范围 | 状态 |",
        "| --- | --- | --- | --- |",
    ]
    statuses = {"pass": "直接通过", "partial": "部分覆盖", "fail": "失败", "not_run": "未验"}
    for case in cases:
        initial = case["fixture"]
        records = f"{format_value(initial['observed'])}〔{initial['layer']}〕"
        if "browser" in case:
            browser = case["browser"]
            records += f"；页面：{format_value(browser['observed'])}"
        if "reviewer" in case:
            records += f"；盲审：{format_value(case['reviewer']['observed'])}"
        lines.append(f"| {case['id']:03} | {format_value(initial['expected'])} | {records} | {statuses[case['status']]} |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("receipt", nargs=3, type=Path)
    p.add_argument("--browser", required=True, type=Path)
    p.add_argument("--reviewer", type=Path)
    p.add_argument("--out", type=Path)
    a = p.parse_args()
    result = markdown(collect(a.receipt, a.browser, a.reviewer))
    if a.out:
        a.out.write_text(result, encoding="utf-8")
    else:
        print(result, end="")
