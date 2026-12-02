"""为单次问题选择当前偏好，追踪回答引用的偏好版本。"""

import json
import re

from .context_budget import estimate_tokens

# 句末标点与空白不构成偏好内容；比较与去重时忽略它们。
_TAIL = "。．.！!？?；;，,、 \t\r\n"


def normalize_rule(rule):
    """去掉句末标点与空白，让同一偏好的不同写法指向同一条记忆。"""
    text = rule.strip()
    while text and text[-1] in _TAIL:
        text = text[:-1].rstrip()
    return text


def project_memory(db, item, terms, limit):
    rows = [dict(row) for row in db.execute(
        """SELECT kind, rule, source FROM memory
           WHERE enabled=1 AND (item IS NULL OR item=?)
           ORDER BY updated DESC, source DESC""", (item,),
    )]
    rows.sort(key=lambda row: sum(len(term) for term in terms if term in row["rule"]),
              reverse=True)
    document, selected = {}, []
    for row in rows:
        category = row["kind"]
        group = document.setdefault(category, [])
        group.append({"rule": row["rule"], "source": row["source"]})
        if estimate_tokens(json.dumps(document, ensure_ascii=False)) > limit:
            group.pop()
            if not group:
                del document[category]
        else:
            selected.append(row)
    return document, selected


def active_preferences(db, item, terms):
    # 最近的四条始终占有位置，其他位置优先给命中问题的旧规则。
    rows = [dict(r) for r in db.execute(
        """SELECT rule,source FROM memory WHERE enabled=1 AND (item IS NULL OR item=?)
           ORDER BY source DESC""", (item,)
    )]
    if len(rows) <= 16:
        return rows
    relevant = sorted(rows[4:], key=lambda r: sum(len(t) for t in terms if t in r["rule"]), reverse=True)
    return rows[:4] + relevant[:12]


def history_filter(db, item, mid):
    where = """FROM message m WHERE item IS ? AND id<? AND status='完成'
               AND json_extract(m.detail,'$.memory') IS NULL
               AND NOT EXISTS (
                   SELECT 1 FROM json_each(m.detail,'$.memory_sources') ref
                   WHERE ref.value NOT IN (
                       SELECT source FROM memory WHERE enabled=1 AND (item IS NULL OR item=?)
                   )
               )"""
    args = [item, mid, item]
    # 旧版本没有记录偏好依赖。原话可能只在表格、步骤说明或图中出现。
    retirements = list(db.execute(
        """SELECT old.rule, MAX(revision.source) FROM retired_rule old
           JOIN memory revision ON revision.id=old.memory
           WHERE (old.item IS NULL OR old.item=?)
           AND NOT EXISTS (SELECT 1 FROM memory active WHERE active.enabled=1
               AND (active.item IS NULL OR active.item=?) AND active.rule=old.rule) GROUP BY old.rule""",
        (item, item),
    ))
    if retirements:
        retired = [row[0] for row in retirements]
        where += """ AND NOT EXISTS (SELECT 1 FROM json_each(?) old
                    WHERE instr(m.body,old.value)>0 OR EXISTS (
                        SELECT 1 FROM json_tree(m.detail) cell
                        WHERE cell.type='text' AND instr(cell.atom,old.value)>0
                    ))"""
        args.append(json.dumps(retired, ensure_ascii=False))
        # 旧安装版没有来源标记；当时直接询问偏好的回答可能只留下值或转述。
        where += """ AND NOT (m.reply_to IS NOT NULL AND m.id<?
                   AND json_type(m.detail,'$.memory_sources') IS NULL AND EXISTS (
                       SELECT 1 FROM message q WHERE q.id=m.reply_to
                       AND (instr(q.body,'偏好') OR instr(q.body,'喜好') OR instr(q.body,'我喜欢')
                            OR instr(q.body,'记住') OR instr(q.body,'已保存'))
                   ))"""
        args.append(max(row[1] for row in retirements))
    return where, tuple(args)


def memory_dependencies(question, facts, sources, reported, answer, components, terms):
    rules = {r["source"]: r["rule"] for r in facts if "rule" in r}
    if not rules:
        return []
    declared = {i for i in reported if i in rules}
    if re.search(r"偏好|喜好|我.{0,4}(?:喜欢|习惯)|记得我|记住|已保存|我的要求", question):
        # 通用回忆请求常只回显值，未必逐字复述规则。
        declared.update(rules)
    else:
        content = answer + json.dumps(components, ensure_ascii=False)
        for source, rule in rules.items():
            if rule in content or any(t in rule for t in terms):
                declared.add(source)
    if re.search(r"刚才|之前|上述|继续|接着|再说|上次|那个|这个|它|其中|第.{1,3}[步项种个]", question):
        # 概括、改写上一轮仍依赖其偏好来源。已有依赖以当下仍有效的版本为准。
        for row in sources:
            declared.update(i for i in row.get("memory_sources", ()) if i in rules)
    return sorted(declared)


MEMORY_GUIDANCE = (
    "当前偏好仅以基础记忆或事项与启用偏好中的 rule 为准。历史消息只供回溯事实，"
    "停用、纠正后的规则不得从旧对话推断恢复。回答若使用了其中的偏好，"
    "输出 JSON 对象，在 body、components（普通文字为 []）之外，用 memory_sources 列出"
    "实际影响答案的偏好 source 整数。"
)
