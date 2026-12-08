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
    first = panel("位置排布", {"type":"diagram","kind":"architecture","groups":[{"id":"a","label":"群组"}]})
    too_many = panel("位置排布", {"type":"diagram","kind":"architecture","nodes":[
        {"id":f"n{i}","label":f"位{i}"} for i in range(120)],"groups":[{"id":f"g{i}","label":str(i)} for i in range(9)]})
    web = {"type":"web_visual","title":"跨格施工图","reason":"spanning"}
    html = "<!DOCTYPE html><html lang='zh-CN'><body><h1>施工区跨格结果</h1><p>北区 × 东区</p></body></html>"
    return [
        wire({"body":"按行列展示。","component":first,"tail":"看这张图时，先看第一行。"}),
        wire({"component":periodic,"body":"坐标矩阵已交付。"}),
        wire({"body":"过道留空。","component":seats}),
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


    ]
