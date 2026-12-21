"""Deterministic branch/reading-section samples for browser layout acceptance."""
import os

def report_balance_probes():
    steps = ["拆分岗位任务", "判断任务可否标准化", "由工具接管重复工作", "保留人工判断与担责", "合并并重组岗位", "成本下降与需求变化", "核对新任务和转岗情况"]
    edges = [(0, 1, None), (1, 2, "是"), (1, 3, "否"), (2, 4, None), (3, 4, None), (4, 5, None), (5, 6, None)]
    for mode in ("caption", "cards", "shared", "linear"):
        detailed = mode != "caption"
        title = "虚构岗位的影响路径"
        explanation = {"takeaway": "影响先出现在任务层", "note": "以虚构流程为例，上方展示不同任务怎样汇到岗位变化。"}
        if detailed and os.getenv("YUNYI_BALANCE_OBSERVE") != "1":
            explanation["points"] = [
                {"title": "可标准化任务", "text": "输入和输出都稳定的重复工作适合先交给工具。团队应留下抽检环节，核对工具处理结果与原始记录。"},
                {"title": "需要人工判断的任务", "text": "遇到规则之外的情况，由人解释取舍、确认质量并承担后果。工具可以辅助准备资料，但最后的决定仍保留在人手里。"},
                {"title": "岗位为什么会重组", "text": "两类任务改变的是同一个岗位的工作分配。流程合并以后，记录每天哪些任务减少、哪些判断环节仍然必需。"},
            ]
        a = "只看岗位名称会掩盖不同任务的差异。先核对一周的实际工作记录，再识别哪一步最容易被标准化。"
        b = "选择一个可反复验证的任务，先与原流程并行记录错误和返工，再决定是否切换。保留人工确认和责任人。"
        tail = {
            "caption": "",
            "cards": f"以下是隔离样例的两块补充。\n\n## 常见误读\n\n### 识别任务差异\n\n{a}\n\n## 应对办法\n\n### 并行验证\n\n{b}",
            "shared": f"## 核查要点\n\n### 常见误读\n\n{a}\n\n### 应对办法\n\n{b}",
            "linear": ("先核对定义，再看证据，最后说明局限。这三个判断必须按依赖顺序阅读。"
                        "只有确定哪些步骤可以复核，才知道何时可以调整流程。\n\n"
                        "开始核对记录后，需要同时查看每一条记录产生时的原始条件。"
                        "无法恢复原始条件的记录可以留作线索，随后应从完整的样例重新验证。"
                        "这一步完成后才能判断结论适用于哪些任务；在此之前先保留原有顺序。"
                        "完整记录也需要对照其他环节，以免将偶发变化误当成长期趋势。"),
        }[mode]
        yield f"布局平衡夹具 {mode}", [{"kind": "tool", "name": "deliver_flowchart", "args": {
            "body": f"隔离样例 {mode}：同一个岗位，任务变化各不相同。", "title": title, "explanation": explanation,
            "lanes": 3 if mode == "cards" else 2, "nodes": [{"id":f"n{i}", "label": label,
                "shape": "decision" if i == 1 else "process",
                "rank": (0,1,2,2,3,4,5)[i], "lane": 2 if mode == "cards" and i == 3 else int(i == 3)}
                for i,label in enumerate(steps)],
            "edges": [{"source":f"n{x}","target":f"n{y}", **({"label":z} if z else {})} for x,y,z in edges],
            "tail":tail,
        }}]
