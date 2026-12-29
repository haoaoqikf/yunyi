"""Synthetic inputs for the two-dimensional layout regression."""
import json

def layout_balance_probe(mode):
    brief = "示例结论：样本增长，数据口径不变。"
    table = {"type":"table","title":"样本明细","columns":["类别","说明","数量"],"select":"row",
             "rows":[[f"类别 {i}", "这是一项完整的样本说明，需要阅读全部内容。",str(i*10)] for i in range(1,9)]}
    chart = {"type":"chart","kind":"line","title":"样本趋势","x":{"label":"年度"},"y":{"label":"数量","unit":"件"},
             "categories":["2020","2021","2022","2023","2024","2025"],"series":[{"label":"样本","values":[10,12,9,18,20,32]}]}
    if mode=="整页":
        chart = {**chart,"categories":[str(1985+i) for i in range(24)],
                 "series":[{"label":"样本","values":[10+i*2+(i%5)*3 for i in range(24)]}]}
        return [
            {"kind":"tool","name":"deliver_visual","args":{"title":"样本趋势","layout":chart,
             "opening":brief,"explanation":{"takeaway":"样本趋势先回落后增长。","note":"口径一致，单位为件。",
                "points":[{"title":f"阶段 {i}","text":"各阶段样本及其变化需要结合原有口径核对。这里是独立演示说明，数值和来源均不作真实市场判断。"*2} for i in range(1,4)]}}},
            {"kind":"text","text":brief+'\n\n<!-- yunyi-page: {"regions":[{"kind":"main","items":["t0","v1"],"share":6}]} -->'},
        ]
    children=[{"type":"text","text":brief},{"type":"group","title":"详细样例","children":[table,{"type":"text","text":"保留原有数据口径。"}]}]
    if mode=="对照":
        children=[chart,{**chart,"title":"另一组趋势","series":[{"label":"另一组","values":[12,14,16,18,22,24]}]}]
    if mode=="网格":
        layout={"type":"grid","columns":2,"children":children}
    else:
        layout={"type":"row","children":children}
        if mode in ("显式","对照"):
            layout["share"]=6
    return [{"kind":"text","text":json.dumps({"body":"这是离线构图验收。","component":{"type":"panel","title":"二维布局样例","layout":layout}},ensure_ascii=False)}]
