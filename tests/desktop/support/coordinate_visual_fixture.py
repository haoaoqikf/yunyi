"""Controlled provider evidence for native coordinates and isolated webpage recovery."""
import json


def _symbols():
    # IUPAC periodic table (https://iupac.org/what-we-do/periodic-table-of-elements/).
    rows = [
        ("H", [1]), ("He", [18]),
        ("Li Be B C N O F Ne", [1, 2, *range(13, 19)]),
        ("Na Mg Al Si P S Cl Ar", [1, 2, *range(13, 19)]),
        ("K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr", range(1, 19)),
        ("Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe", range(1, 19)),
        ("Cs Ba Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn", [1, 2, *range(4, 19)]),
        ("Fr Ra Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og", [1, 2, *range(4, 19)]),
        ("La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu", range(3, 18)),
        ("Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr", range(3, 18)),
    ]
    return [[r+1,c,s] for r,(line,cols) in zip([0,0,*range(1,9)],rows)
            for c,s in zip(cols,line.split(),strict=True)]


def replies():
    def wire(values):
        return json.dumps(values, ensure_ascii=False, separators=(",",":"))
    def panel(title, layout):
        return {"type":"panel","title":title,"layout":layout}
    periodic = panel("元素周期表", {"type":"matrix","rows":9,"columns":18,"cells":_symbols()})
    seats = panel("会场座位", {"type":"matrix","rows":2,"columns":5,
                           "cells":[[1,1,"A1","已订"],[1,2,"A2","空闲"],[1,4,"A3","空闲"],[2,5,"B4"]]})
    categorized_seats = panel("会场座位", {"type":"matrix","rows":2,"columns":14,
        "cells":[[1,1,"A1","已订"],[1,2,"A2","空闲"],[1,4,"A3","空闲"],[2,1,"B1","无障碍"],
                 [2,5,"B4"],[2,11,"B5","保留"],[2,14,"B6","待确认"]]})
    first = panel("位置排布", {"type":"diagram","kind":"architecture","groups":[{"id":"a","label":"群组"}]})
    too_many = panel("位置排布", {"type":"diagram","kind":"architecture","nodes":[
        {"id":f"n{i}","label":f"位{i}"} for i in range(120)],"groups":[{"id":f"g{i}","label":str(i)} for i in range(9)]})
    web = {"type":"web_visual","title":"跨格施工图","reason":"spanning"}
    html = "<!DOCTYPE html><html lang='zh-CN'><body><h1>施工区跨格结果</h1><p>北区 × 东区</p></body></html>"
    def semantic_sankey(context):
        names = [tool["function"]["name"] for tool in context["tools"]]
        assert "deliver_visual" in names
        prompt = next(message["content"] for message in reversed(context["messages"]) if message["role"]=="user")
        # The same request must contain both the historical graph name and the user's new numbers.
        assert "桑基图用流带宽度表示流量。只解释。" in prompt
        assert "拿刚才那个画一下" in prompt and "70 元" in prompt and "30 元" in prompt
        return {"kind":"tool","name":"deliver_visual","args":{"title":"每月支出流向","layout":{
            "type":"chart","kind":"sankey","x":{"label":"收支去向"},"graphNodes":["收入","房租","吃饭"],
            "series":[{"label":"示例金额","links":[[0,1,70],[0,2,30]]}],
        }}}
    def semantic_web(context):
        assert not context.get("tools"), "补图请求不拥有任何业务工具"
        return {"kind":"text","text":wire({"html":html})}

    catalog = wire({"body":"下面是图表类型。部分使用场景可以拖动滑杆查看不同参数。", "components":[
        panel(title, {"type":"table","columns":["图种","用途"],"rows":[[first,"示例"],[second,"说明"]]})
        for title,first,second in (("数值与统计类图形","折线","柱状"),("结构与关系类图形","矩阵","流程图"))
    ]})
    order = panel("订单变化", {"type":"chart","kind":"line","x":{"label":"日期"},"categories":["周一","周二"],
                               "series":[{"label":"订单","values":[100,120]}]})
    missing_slider = wire({"body":"周二订单增加。","component":order}) + "\n\n" + wire({
        "body":"参数配置","component":panel("调整订单", {"type":"slider","bind":"orders"}),
        "tail":"来源：示例订单。",
    })
    def still_missing_slider(context):
        assert any("面板校验后缺少 slider" in str(message.get("content")) for message in context["messages"])
        return {"kind":"text","text":missing_slider}

    def broken_diagram(text, *, oversized=False, group_only=False):
        layout = {"type":"diagram", "kind":"architecture", "groups":[{"label":"应用层"}]}
        if oversized:
            layout.update(nodes=[{"id":f"n{i}", "label":f"系统{i}"} for i in range(25)], edges=[])
        if group_only:
            layout.update(nodes=[{"id":"ui","label":"界面"}], edges=[])
        return wire({"body":text, "component":panel("项目架构", layout)})

    def typed_repair(context, *, multiple=False, web=False, kind="architecture"):
        tools = {item["function"]["name"]:item["function"]["parameters"] for item in context["tools"]}
        expected = {"repair_native_diagram", "diagram_requires_web"} if web else {"repair_native_diagram"}
        assert set(tools) == expected, tools.keys()
        schema = tools["repair_native_diagram"]["properties"]["diagrams"]["items"]
        assert schema["required"] == ["kind","nodes","edges"]
        assert schema["properties"]["nodes"]["maxItems"] == 24
        assert schema["properties"]["groups"]["items"]["required"] == ["id","label"]
        assert schema["properties"]["kind"]["enum"] == [kind]
        if web:
            return {"kind":"tool","name":"diagram_requires_web","args":{"brief":"保留全部 25 个系统及其分组。"}}
        graph = {"kind":kind,"title":"主要模块", "nodes":[
            {"id":"ui","label":"界面"},{"id":"core","label":"核心"}], "edges":[{"from":"ui","to":"core"}]}
        if multiple:
            sections = [{"kind":kind, "title":f"系统分图 {group+1}",
                         "nodes":[{"id":f"n{i}", "label":f"系统{i}"} for i in nodes], "edges":[]}
                        for group,nodes in enumerate((range(13), range(13,25)))]
        else:
            graph["groups"] = [{"id":"app","label":"应用层"}]
            graph["nodes"][0]["group"] = "app"
            sections = [graph]
        return {"kind":"tool","name":"repair_native_diagram","args":{"diagrams":sections}}

    def bounded_repair(context):
        return typed_repair(context, multiple=True)

    def repair_failed(context):
        assert any(item["function"]["name"] == "repair_native_diagram" for item in context["tools"])
        return {"kind":"tool","name":"repair_native_diagram","args":{"diagrams":[{"kind":"architecture","groups":[]}]}}

    def overview_repair(context):
        tools = {item["function"]["name"] for item in context["tools"]}
        assert tools == {"repair_native_diagram", "diagram_requires_web"}
        prompt = next(message["content"] for message in reversed(context["messages"]) if message["role"] == "user")
        assert "重新画一下" in prompt and "原问题" in prompt and "架构图" in prompt
        assert "原项目的结构已整理" in prompt and "groups" in prompt
        return {"kind":"tool","name":"repair_native_diagram","args":{"diagrams":[
            {"kind":"architecture","title":"真实项目总览","nodes":[{"id":"desktop","label":"桌面"},
             {"id":"core","label":"核心"}],"edges":[{"from":"desktop","to":"core"}]}]}}

    def begin_web(context):
        return typed_repair(context, web=True)

    def large_architecture_web(context):
        assert not context.get("tools"), "静态网页也没有业务工具"
        elements = "".join(f"<li>系统{i}</li>" for i in range(25))
        return {"kind":"text","text":wire({"html":
            "<!DOCTYPE html><html><body><h1>园区完整架构</h1><ol>"+elements+"</ol></body></html>"})}

    failure_prose = "项目由桌面与核心组成。"

    return [
        wire({"body":"按行列展示。","component":first,"tail":"看这张图时，先看第一行。"}),
        wire({"component":periodic,"body":"坐标矩阵已交付。"}),
        wire({"body":"过道留空。","component":categorized_seats}),
        wire({"body":"已标注施工点。","component":first}),
        wire({"body":"按位置标注施工点。","component":too_many,"tail":"看这张图时，先看第一行。\n\n甲乙相邻。"}),
        html,
        wire({"body":"已有座位图可以照看。","component":seats}) + "\n\n"
        + wire({"body":"另一张展示工区。","component":web,"tail":"看这张图时，先看标记。\n\n此说明独立成立。"}),
        html,
        wire({"body":"保留可读方案。","component":web,"tail":"看这张图时，先看第一行。"}),
        wire({"body":"此图已尝试。","component":web,"tail":"看这张图时，先看标记。"}),
        "无法给出完整页面",
        "坐标矩阵可以保留精确位置。",
        "桑基图用流带宽度表示量。",
        wire({"body":"示例使用假设数据，总量是 10。", "component":panel("流量去向", {
            "type":"chart","kind":"sankey","x":{"label":"来源与去向"},
            "graphNodes":["来源","去向甲","去向乙"],
            "series":[{"label":"示例流量","links":[[0,1,7],[0,2,3]]}],
        })}),
        "桑基图仅解释，不要求示例。",
        wire({"body":"第一块有效，不要重做。","component":seats}) + "\n\n" +
        wire({"body":"第二块有一个位置错误。","component":panel("有误位置", {
            "type":"matrix","rows":2,"columns":2,"cells":[[1,1,"甲"],[1,1,"乙"]]
        })}),
        wire({"component":panel("已修第二块", {
            "type":"matrix","rows":2,"columns":2,"cells":[[1,1,"甲"],[2,2,"乙"]]
        })}),
        wire({"body":"这次需要超过原生上限。","component":panel("大幅分区图", {
            "type":"matrix","rows":30,"columns":28,"cells":[[1,1,"东"],[30,28,"西"]]
        })}),
        html,
        "桑基图用流带宽度表示流量。只解释。",
        semantic_sankey,
        "这 100 元分给房租和吃饭。",
        {"kind":"tool","name":"deliver_visual","args":{"title":"全部分区","web_reason":"spanning","brief":"北区跨两个位置。"}},
        semantic_web,
        "我已整理出分区。",
        {"kind":"tool","name":"deliver_visual","args":{"title":"该图","web_reason":"spanning","brief":"只读用地。"}},
        "这次保留文字说明。",
        {"kind":"tool","name":"deliver_visual","args":{"title":"误触发","layout":seats["layout"]}},
        "只保留位置说明。",
        catalog,
        missing_slider,
        still_missing_slider,
        broken_diagram(failure_prose),
        repair_failed,
        broken_diagram("原项目的结构已整理。", group_only=True),
        overview_repair,
        broken_diagram("展开全部系统。", oversized=True),
        begin_web,
        large_architecture_web,
        broken_diagram("禁止网页时按层分开。", oversized=True),
        bounded_repair,
        broken_diagram("这次按完整节点交付。", oversized=True),
        repair_failed,
        large_architecture_web,
    ]
