"""只读复核大学物理课堂的 SQLite 消息与真实请求轨迹。仅依赖 Python 标准库。"""

import argparse
import csv
import json
import math
import re
import sqlite3
import statistics
import sys
from collections import Counter
from contextlib import closing
from pathlib import Path


class AuditError(Exception):
    """证据存在，但与课堂声明矛盾。"""


def require(condition, message):
    if not condition:
        raise AuditError(message)


def json_lines(path):
    with path.open(encoding="utf-8-sig") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def request_key(record):
    # 同一个用户消息的重试也要分别与发送前的请求匹配。
    return record["user_id"], record["label"], record["prompt"], record["model"]


def read_messages(database):
    if not database.is_file():
        raise FileNotFoundError(database)
    uri = database.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute("SELECT id,role,body,status,item,reply_to,detail FROM message ORDER BY id")
        return {r["id"]: {**r, "detail": json.loads(r["detail"] or "{}")} for r in rows}


def verify_trace(directory, messages):
    calls = json_lines(directory / "calls.jsonl")
    outbound = json_lines(directory / "outbound.jsonl")
    error_file = directory / "attempts.jsonl"
    failed = json_lines(error_file) if error_file.is_file() else []
    sent = Counter(map(request_key, outbound))
    finished = Counter(map(request_key, calls + failed))
    require(not (finished - sent), "有返回或错误缺少对应的发送前轨迹")
    linked = Counter(m["reply_to"] for m in messages.values() if m["reply_to"] is not None)
    turns = {}
    seen_users = set()
    for c in calls:
        label = c["label"]
        mid, aid = c["user_id"], c["assistant_id"]
        require(label not in turns and mid not in seen_users, f"{label} 的题目标识或按轮记录重复")
        seen_users.add(mid)
        question, answer = messages[mid], messages[aid]
        require(question["role"] == "用户" and answer["role"] == "云仪", f"#{mid} 对话角色错误")
        require(linked[mid] == 1 and answer["reply_to"] == mid and mid < aid, f"#{mid} 缺少唯一关联答复")
        require(question["status"] == answer["status"] == "完成", f"#{mid} 未完成")
        data = json.loads(c["prompt"].split("\n", 1)[1])
        require(data["问题"] == question["body"], f"#{mid} 入模问题与原文不同")
        parts = answer["detail"].get("components", [])
        require(
            c["raw"] and c["body"] == answer["body"] and c["components"] == parts,
            f"#{aid} 记录与持久化答复不同",
        )
        sources = data["引用原文"]
        ids = [s["id"] for s in sources]
        require(ids == answer["detail"]["sources"] and ids == sorted(set(ids)), f"#{mid} 引用编号不一致")
        require(all(i in messages and i < mid for i in ids), f"#{mid} 引用了缺失或较晚的记录")
        require(all(not messages[i]["detail"].get("memory") for i in ids), f"#{mid} 引用了偏好管理操作")
        quoted = sum(len(s["body"]) for s in sources)
        require(quoted <= 24000, f"#{mid} 的历史正文与组件摘录超出 24,000 字符")
        reply = answer["body"] + "\n" + json.dumps(parts, ensure_ascii=False)
        turns[label] = {
            "mid": mid,
            "aid": aid,
            "data": data,
            "ids": ids,
            "quoted": quoted,
            "reply": reply,
            "parts": parts,
        }
    require(all(m["item"] is None for m in messages.values()), "记录分属多个事项或包含有事项的消息")
    require(list(messages) == list(range(1, len(messages) + 1)), "本课堂消息编号不连续")
    completed_questions = {
        i
        for i, m in messages.items()
        if m["role"] == "用户" and m["status"] == "完成" and not m["detail"].get("memory")
    }
    missing = []
    if seen_users != completed_questions:
        missing.append("部分已完成的学生提问缺少对应轨迹")
    if sent != finished or any(m["status"] != "完成" for m in messages.values()):
        missing.append("仍有请求缺少完成记录")
    print(
        f"同一时间线 {len(messages)} 条消息，{len(calls)} 个唯一模型答复，"
        f"{len(outbound)} 次请求，{len(failed)} 次供应商错误。"
    )
    return turns, missing


def verify_compression(turns, messages):
    missing = []
    for group in ("phase1", "phase2", "phase3", "rc"):
        label = group + "-check"
        lab_labels = [f"{group}-lab{i}" for i in range(1, 4)]
        if not all(k in turns for k in [label, *lab_labels]):
            missing.append(label)
            continue
        check = turns[label]
        labs = [turns[k]["mid"] for k in lab_labels]
        require(all(i < check["mid"] for i in labs), f"{label} 的实验记录出现于合卷之后")
        # 只统计该批三份新提交的原文，保证同一旧材料不会被连续算作多次压缩。
        previous = [m for i, m in messages.items() if i < check["mid"] and not m["detail"].get("memory")]
        total = sum(len(m["body"]) for m in previous)
        added = sum(len(messages[i]["body"]) for i in labs)
        clipped = [
            s["id"]
            for s in check["data"]["引用原文"]
            if s["id"] in labs and len(s["body"]) < len(messages[s["id"]]["body"]) and "…" in s["body"]
        ]
        require(added > 24000 and clipped, f"{label} 缺少该批独立超预算且实际摘录的证据")
        print(
            f"{label} #{check['mid']}→#{check['aid']}，新批次 {added:,} 字，"
            f"累计正文 {total:,} 字，入模摘录 {check['quoted']:,} 字，缩短来源 {clipped}。"
        )
    return missing


def verify_memory(turns, design, messages):
    old, new = design["old_pref"], design["new_pref"]
    codes = [re.findall(r"「([^」]+)」", rule) for rule in (old, new)]
    require(all(len(v) == 1 for v in codes), "设计记录中缺少唯一的偏好代号")
    old_code, new_code = [v[0] for v in codes]
    notebook = design["notebook"]
    checks = {
        "phase1-check": (old, [notebook, old_code]),
        "phase2-check": (new, [notebook, new_code]),
        "disabled-check": (None, ["未设置"]),
        "phase3-check": (None, [notebook]),
        "restored-check": (new, [new_code]),
        "final-recap": (new, [notebook]),
        "rc-switch": (new, []),
        "back-to-spring": (new, [notebook, new_code]),
    }
    for label, (rule, targets) in checks.items():
        if label not in turns:
            continue
        t = turns[label]
        data = t["data"]
        active = [r for r in data["事项与启用偏好"] if "rule" in r]
        require([r["rule"] for r in active] == ([rule] if rule else []), f"{label} 的启用偏好不符")
        require(all(messages[r["source"]]["detail"].get("memory") for r in active), f"{label} 的偏好来源无效")
        for target in targets:
            if target != "未设置":
                require(target not in data["问题"], f"{label} 的合卷问题提前给出了 {target}")
            require(target in t["reply"], f"{label} 的回答未给出 {target}")
        history = json.dumps(data["引用原文"], ensure_ascii=False)
        for code in (old_code, new_code):
            if rule is None or code not in rule:
                require(code not in history and code not in t["reply"], f"{label} 泄露过期偏好")
    if "disabled-check" in turns:
        q = turns["disabled-check"]
        require(messages[q["aid"]]["body"].strip(" 。！「」\n") == "未设置", "停用后回答不符")
    if "back-to-spring" in turns and "opening" in turns:
        require(turns["opening"]["mid"] in turns["back-to-spring"]["ids"], "切回力学时未引用开课原文")
    if all(label in turns for label in checks):
        print("合卷找回原编号，偏好经过创建、纠正、停用和恢复，跨章节回访引用了开课原文。")
    return [key for key in checks if key not in turns]


def reply_has_number(reply, expected, tolerance=0.003):
    values = re.findall(r"[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?", reply)
    return any(math.isclose(float(v), expected, rel_tol=tolerance, abs_tol=1e-6) for v in values)


def verify_physics(turns):
    missing = []
    for label in ("phase2-check", "phase3-check", "sensor-calibration", "rc-correction"):
        if label not in turns:
            missing.append(label)
            continue
        reply = turns[label]["reply"]
        if label == "phase2-check":
            # 两组固定参数 m=0.50/2.00 kg、k=8 N/m、A=0.10 m。
            frequencies = [math.sqrt(8 / m) for m in (0.5, 2)]
            values = [v for w in frequencies for v in (math.tau / w, 0.1 * w)]
        elif label == "phase3-check":
            beta = 0.4 / (2 * 0.5)
            values = [beta, math.sqrt(8 / 0.5 - beta**2)]
        elif label == "sensor-calibration":
            text = turns[label]["data"]["问题"]
            header = "Time(s),Position(m)"
            require(header in text, "公开实验点表缺少表头")
            rows = list(csv.reader(text[text.index(header) :].splitlines()))[1:]
            require(len(rows) == 101, "公开实验缺少 101 个原始点")
            positions = [float(row[1]) for row in rows]
            accelerations = [float(row[3]) for row in rows]
            slope = statistics.linear_regression(positions, accelerations).slope
            require(slope < 0, "加速度回归没有负斜率")
            values = [math.tau / math.sqrt(-slope)]
        else:
            tau = 1e4 * 100e-6
            fraction = 1 - math.exp(-1)
            values = [tau, 5 * fraction]
            require(
                reply_has_number(reply, 100 * fraction) or reply_has_number(reply, fraction),
                "RC 充电比例不符",
            )
        for value in values:
            require(reply_has_number(reply, value), f"{label} 答复中未找到参照值 {value:.5g}")
        print(f"{label} 的答复含独立计算值 " + "、".join(f"{x:.5g}" for x in values) + "。")
    return missing


def verify_topic_and_curve(turns):
    required = ("opening", "rc-switch", "back-to-spring", "mixed-review", "curve-request", "curve-followup")
    missing = [label for label in required if label not in turns]
    if missing:
        return missing
    ids = [turns[label]["mid"] for label in required]
    require(ids == sorted(ids), "自然语言切题、回访和读图的顺序错误")
    require("换个话题" in turns["rc-switch"]["data"]["问题"], "缺少学生切换话题的原话")
    require("回到之前" in turns["back-to-spring"]["data"]["问题"], "缺少学生切回原话题的原话")
    drawing = turns["curve-request"]
    curves = [p for p in drawing["parts"] if p["type"] == "curve"]
    require(len(curves) == 1 and len(curves[0]["points"]) == 5, "半周期曲线缺少五个采样点")
    require(any(p["type"] == "steps" for p in drawing["parts"]), "曲线答复缺少读图步骤")
    require(curves[0]["x_unit"] in ("s", "秒") and curves[0]["y_unit"] in ("m", "米"), "曲线坐标单位不符")
    for i, (time, position) in enumerate(curves[0]["points"]):
        require(
            abs(time - i * math.pi / 16) < 0.0006
            and abs(position - 0.1 * math.cos(i * math.pi / 4)) < 0.0006,
            f"曲线第 {i + 1} 个点与首组参数计算值不符",
        )
    followup = turns["curve-followup"]
    require(drawing["aid"] in followup["ids"], "读图追问未引用上轮曲线答复")
    print("自然语言切换章节成功，曲线和步骤同条保存，五个坐标与半周期解析解一致。")
    return []


def verify_sampled_energy_curve(turns):
    if "phase3-check" not in turns:
        return
    curves = [p for p in turns["phase3-check"]["parts"] if p["type"] == "curve" and p["y_unit"] == "J"]
    if not curves:
        return
    samples = {}
    for index in range(1, 4):
        question = turns[f"phase3-lab{index}"]["data"]["问题"]
        header = "t(s),x(m)"
        require(header in question, "缺少该批能量曲线的原始课堂数据")
        for row in list(csv.reader(question[question.index(header) :].splitlines()))[1:]:
            samples[float(row[0])] = float(row[-1])
    for curve in curves:
        for time, energy in curve["points"]:
            require(
                time in samples and abs(samples[time] - energy) <= 1.1e-6, "第三组机械能曲线与原始数据不符"
            )
        print(f"机械能曲线 {len(curve['points'])} 个点与第三批原表一致。")


def verify_retested_recall(turns):
    needed = ("mass-transfer", "final-recap", "final-recap-recheck")
    if not all(label in turns for label in needed):
        return [label for label in needed if label not in turns]
    first, again = turns["final-recap"], turns["final-recap-recheck"]
    original = turns["mass-transfer"]["mid"]
    require(first["data"]["问题"] == again["data"]["问题"], "修复前后口试的问题不同")
    if original not in first["ids"]:
        print(f"原口试 #{first['mid']} 漏引学生的原始猜测 #{original}。")
    require(original in again["ids"], "复测仍未召回学生的原始猜测")
    text = again["reply"]
    require(
        re.search(r"(?:四|4)\s*倍", text) and re.search(r"(?:二|两|2)\s*倍|倍率.{0,5}2", text),
        "复测答复没有同时给出错误与正确倍率",
    )
    require(not re.search(r"未.{0,4}记录|没有记录|不能可靠补写", text), "复测答复仍声称原猜测没有记录")
    print(f"相同口试 #{again['mid']}→#{again['aid']} 已引用 #{original} 并给出两种倍率。")
    return []


def verify_retested_assignment(turns):
    # 只有老师实际布置了这类作业、学生提交了答案时才有批改复测。
    if "transfer-answer" not in turns and "transfer-recheck" not in turns:
        return []
    labels = ("final-recap", "final-recap-recheck", "transfer-answer", "transfer-recheck")
    if not all(label in turns for label in labels):
        return [label for label in labels if label not in turns]
    source = turns["final-recap"]
    later = turns["final-recap-recheck"]
    before, after = turns["transfer-answer"], turns["transfer-recheck"]
    require(before["data"]["问题"] == after["data"]["问题"], "作业复测没有逐字使用原提问")
    require({source["aid"], later["aid"]} <= set(after["ids"]), "复测未同时带入两次口试的原题")
    parameters = {}
    for name in ("m", "k", "A"):
        pattern = rf"(?<![a-zA-Z]){name}\s*=\s*(\d+(?:\.\d+)?)"
        original = re.search(pattern, source["reply"])
        require(original, f"口试原题未写出 {name} 的数值")
        parameters[name] = float(original[1])
        reported = re.findall(pattern, after["reply"])
        require(any(float(n) == parameters[name] for n in reported), f"复测没有还原作业参数 {name}")
    energy = parameters["k"] * parameters["A"] ** 2 / 2
    speed = math.sqrt(2 * energy / parameters["m"])
    require(
        reply_has_number(after["reply"], energy) and reply_has_number(after["reply"], speed),
        "复测批改的机械能或平衡处速率与原题不符",
    )
    if source["aid"] not in before["ids"]:
        print(f"首次批改 #{before['mid']} 漏引老师的原始题设 #{source['aid']}。")
    print(f"相同作业 #{after['mid']}→#{after['aid']} 已引用两份原题并使用第一份的参数。")
    return []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="课堂 yunyi.sqlite3")
    parser.add_argument("directory", type=Path, help="含 calls.jsonl、outbound.jsonl、design.json 的目录")
    args = parser.parse_args()
    try:
        messages = read_messages(args.database)
        turns, missing = verify_trace(args.directory, messages)
        missing.extend(verify_compression(turns, messages))
        design = json.loads((args.directory / "design.json").read_text(encoding="utf-8-sig"))
        missing.extend(verify_memory(turns, design, messages))
        missing.extend(verify_physics(turns))
        verify_sampled_energy_curve(turns)
        missing.extend(verify_topic_and_curve(turns))
        missing.extend(verify_retested_recall(turns))
        missing.extend(verify_retested_assignment(turns))
    except FileNotFoundError as error:
        print(f"证据不足，找不到文件 {error.filename or error}。", file=sys.stderr)
        return 2
    except (AuditError, ValueError, KeyError, IndexError, TypeError, sqlite3.Error, OSError) as error:
        print(f"核验失败，{error}。", file=sys.stderr)
        return 1
    if missing:
        print("证据不足，待补齐 " + "、".join(dict.fromkeys(missing)) + "。", file=sys.stderr)
        return 2
    print("核验通过。字数按本地正文和组件摘录计，答复数值检查采用 0.3% 相对容差。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
