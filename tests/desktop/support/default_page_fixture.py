"""Reproduce the wide single-diagram page without layout markers."""

def default_page_probe(mode="missing"):
    labels = ["确定方向", "收集反馈", "完成验证", "调整分工", "开始试运行", "记录遇到的问题", "复核变化", "交付结果"]
    chapters = [
        "## 一、确定初始目标\n\n起点是把待解决的问题写清楚，以便后续判断是否做到。\n\n来源：<https://example.com/acceptance/initial>",
        "## 二、说明反馈范围\n\n反馈渠道与审核范围一起记录，方便团队反查此前的选择。",
        "## 三、约定变更边界\n\n调整分工时保留既有记录，每一项调整注明处理人。",
        "## 四、安排小范围试运行\n\n用经过复核的样本测试变化，随后记录现象而非推断。",
        "## 五、选择复核标准\n\n完整复核包括输入、输出和有界的异常处理。",
        "## 六、核对例外情况\n\n将试验中观察到的例外归到对应环节，保留回溯入口。",
        "## 七、形成可回看的结论\n\n使用可复核证据交付说明和下一步判断。",
    ]
    plan=[
      {"kind":"flow","items":["t0"]},
      {"kind":"main","items":["v:八步主线","t1"],"share":5},
      {"kind":"cards","items":[f"t{i}" for i in range(2,8)]},
    ]
    if mode == "invalid":
        plan[-1]["items"].append("t99")
    return {"kind":"tool","name":"deliver_flowchart","args":{
      "body":"隔离场景：用八个步骤概览七段研究记录。",
      "title":"八步主线",
      "lanes":1,
      "nodes":[{"id":f"n{i}","label":label,"rank":i,"lane":0,"shape":"process"} for i,label in enumerate(labels)],
      "edges":[{"source":f"n{i}","target":f"n{i+1}"} for i in range(7)],
      "tail":"\n\n".join(chapters),
      **({"answer_page":{"regions":plan}} if mode != "missing" else {}),
    }}


def seven_text_page_probe():
    """One provider result, seven same-level topic cards and no figures."""
    return {"kind":"tool", "name":"deliver_answer_page", "args":{
        "body":"七个独立观察点均以本轮材料为准。",
        "answer_page":{"regions":[{"kind":"cards","items":[f"t{i}" for i in range(1,8)]}]},
        "sections":[{"heading":f"主题 {i}", "text":f"保留第 {i} 节的完整说明。"} for i in range(1,8)],
    }}


def progressive_page_probe(await_advance):
    import json

    body = "先给可核对的阶段趋势。"
    plan = {"regions":[{"kind":"flow","items":["t0"]},
                       {"kind":"main","items":["v1","t1"],"share":6},
                       {"kind":"cards","items":["t2","t3"]}]}
    marker = "\n\n<!-- yunyi-page: " + json.dumps(plan, ensure_ascii=False) + " -->\n\n"
    chart = {"type":"panel","title":"阶段趋势","layout":{
        "type":"chart","kind":"bar","title":"阶段趋势","x":{"label":"季度"},"y":{"label":"样例"},
        "categories":["A","B"],"series":[{"label":"组","values":[6,9]}],"select":"point",
    }}
    chart_wire = "```json\n" + json.dumps({"component":chart}, ensure_ascii=False) + "\n```\n\n"
    return {"kind":"gated_text", "fragments":[body + marker, chart_wire, "## 图旁解读\n\n说明图中的示例变化。\n\n## 适用边界\n\n保留核对口径。\n\n## 后续工作\n\n记录验证结果。"],
            "await_advance":await_advance}


def chapter_page_probe(styled=False):
    """Multiple compact chapters, a dense full-width section."""
    names = ["到站量", "换乘量", "出站量", "分站客流"]
    axes = [{"key": "time", "label": "时段", "categories": ["上午", "中午", "下午"]},
            {"key": "station", "label": "站点", "categories": [f"站点{i}" for i in range(20)]}]
    sections = [{"heading": name + "变化", "figures": [name], "layout": "wide",
                 "takeaway": name + ("下滑。" if styled and i == 1 else "增加。"), "context": "采样单位为人次。"} for i, name in enumerate(names)]
    charts = [{"title": name, "kind": "line", "axis": "station" if i == 3 else "time", "unit": "人次",
               "series": [{"label": name, "values": list(range(20)) if i == 3 else [19,16,11] if styled and i == 1 else [11,16,19]}]}
              for i, name in enumerate(names)]
    presentation = {
        "regions": [{"kind": "flow", "items": ["t0"]}, {"kind": "cards", "items": ["t1","t2","t3","t4"]}],
        "presentation": {"t0": {"role": "headline"}, "t1": {"surface": "card", "tone": "positive"},
                         "t2": {"surface": "light", "tone": "adverse"}, "t3": {"surface": "open"}},
    }
    return {"kind": "tool", "name": "deliver_chart_group", "args": {
        "summary": "客流观测样例。", "axes": axes, "sections": sections, "charts": charts,
        **({"answer_page": presentation} if styled else {}),
    }}


def text_axes_probe():
    import json
    plan = {
        "regions": [{"kind": "flow", "items": ["t0"]},
                    {"kind": "group", "items": ["v:样例读数", "t1"]}],
        "presentation": {"t0": {"role": "metric", "tone": "positive", "size": "2xl", "emphasis": "strong"}},
    }
    marker = "<!-- yunyi-page: " + json.dumps(plan, ensure_ascii=False) + " -->"
    return [
        {"kind": "tool", "name": "deliver_visual", "args": {
            "title": "样例读数", "layout": {"type": "group", "title": "可组合文字", "surface": "card", "children": [
                {"type": "text", "text": "一份独立的文字内容", "role": "subtitle"},
                {"type": "text", "text": "+128.60万元", **plan["presentation"]["t0"]},
                {"type": "text", "text": "确认口径后再比较", "role": "body", "tone": "warning", "size": "sm", "emphasis": "medium"},
            ]},
        }},
        {"kind": "text", "text": "+128.60万元\n\n" + marker + "\n\n## 统计口径\n\n这是离线合成数据。"},
    ]
