"""独立图表用例的值与验收参考稿完全相同。每条回答只有一个图。"""
import json

from pair_charts import _axis, _chart
from pair_diagrams import _diagram, _edge, _node


def build(group):
    def series(label, values):
        return {"label": label, "values": values}

    def categorical(kind, title, categories, y, entries, **kwargs):
        return _chart(kind, title, _axis("类别"), _axis(*y), entries, categories=categories, **kwargs)

    months = [f"{i}月" for i in range(1, 6)]
    stats = [
        (categorical("line", "月末结余", ["十二月", "一月", "二月", "三月", "四月"],
                     ("结余", "元"), [series("结余", [20, 35, 27, 51, 49])]), ["二月", "27", "三月", "51"]),
        (categorical("bar", "专注时间", ["周一", "周二", "周三", "周四", "周五"],
                     ("专注", "小时"), [series("专注", [2, 4, 3, 5, 6])], palette="orange", highlight=4), ["周三", "3", "周五", "6"]),
        (categorical("area", "月度新增订阅", months, ("新增订阅", "人"),
                     [series("新增订阅", [12, 19, 15, 28, 31])]), ["3月", "15", "31"]),
        (_chart("scatter", "投入与回报", _axis("工时", "小时"), _axis("完成量", "项"), [
          {"label": "完成量", "points": [[1,4], [2,3], [3,8], [4,6], [5,10], [6,7]]}]), ["小时", "10", "7"]),
        (categorical("pie", "渠道份额", ["自营", "合作", "其他"], ("份额", "%"),
                     [series("份额", [50,30,20])]), ["自营", "50", "合作", "30", "其他"]),
        (categorical("ring", "工单状态", ["完成", "进行中", "待处理"], ("占比", "%"),
                     [series("占比", [60,25,15])]), ["完成", "60", "待处理", "15"]),
        (categorical("mixed", "计划与实绩", ["甲日", "乙日", "丙日"], ("数量", "件"), [
           {**series("实绩", [4,6,9]), "kind":"bar"}, {**series("计划", [5,7,8]), "kind":"line"},
        ]), ["实绩", "计划", "9", "8"]),
        (_chart("histogram", "签收时长分布", _axis("签收时长", "小时"), _axis("频数", "单"),
          [{"label":"样本", "samples":[0,1]+[2.5]*5+[4.5]*9+[6.5]*3+[8]}], binCount=4), ["[0, 2)", "5", "9", "[6, 8]"]),
        (_chart("heatmap", "时段工作负荷", _axis("班次"), _axis("区域"),
          [{"label":"工作量", "cells":[[0,0,0],[1,0,4],[2,0,8],[0,1,6],[1,1,None],[2,1,2]]}],
          categories=["早班","午班","晚班"], yCategories=["甲区","乙区"]), ["乙区", "午班", "0", "—"]),
        (_chart("boxplot", "处理时长分布", _axis("分组"), _axis("时长", "分钟"),
          [{"label":"样本", "boxes":[[1,2,4,6,8],[2,4,5,7,9]]}], categories=["甲组","乙组"]), ["中位数", "甲组", "乙组", "9"]),
        (categorical("funnel", "注册转化", ["到达","注册","试用","完成"], ("人数","人"),
                     [series("人数",[1000,600,300,100])]), ["到达", "1000", "完成", "100"]),
        (categorical("waterfall", "预算桥接", ["期初","增收","冲销"], ("金额","万元"),
                     [series("变动",[10,4,-3])]), ["增收","14","冲销","-3","11"]),
        (_chart("sankey", "配送流向", _axis("节点"), _axis("数量","件"),
           [{"label":"件数", "links":[[0,1,6],[0,2,4],[1,3,6],[2,3,4]]}],
           graphNodes=["仓库","北线","南线","签收"]), ["仓库","北线","签收","6","4"]),
        (_chart("relation", "团队协作", _axis("参与方"), _axis("协作次数","次"),
           [{"label":"次数", "links":[[0,1,4],[1,2,3],[2,3,2],[1,3,1]]}],
           graphNodes=["设计","研发","测试","运营"]), ["设计","研发","测试","运营"]),
        (_chart("treemap", "费用构成", _axis("费用归属"), _axis("金额","万元"), [
          {"label":"费用", "tree":[{"label":"工程","children":[{"label":"人工","value":40},{"label":"材料","value":20}]},
                                  {"label":"运营","children":[{"label":"服务","value":25},{"label":"推广","value":15}]}]},
         ]), ["工程", "人工", "40", "运营", "15"]),
    ]
    engineering = [
        (_diagram("flow","退款处理", [
          _node("start","收到申请",shape="terminal"), _node("check","是否超过7天？",shape="decision"),
          _node("refund","原路退款",shape="terminal"), _node("manual","人工复核",shape="terminal")
        ], [_edge("start","check","判断"),_edge("check","refund","否"),_edge("check","manual","是")]),
          ["收到申请","是否超过7天","原路退款","人工复核"]),
        (_diagram("architecture","库存查询架构",[
          _node("ui","桌面客户端",group="entry"),_node("backend","查询服务",group="service"),_node("data","库存表",group="store")],
          [_edge("ui","backend","请求"),_edge("backend","data","读取")],
          groups=[_node("entry","接入层"),_node("service","服务层"),_node("store","数据层")]), ["桌面客户端","查询服务","库存表"]),
        (_diagram("state","工单状态迁移",[_node("new","待处理",shape="initial"),_node("work","处理中"),_node("done","已完成",shape="final")],
          [_edge("new","work","接单"),_edge("work","done","完成")]), ["待处理","处理中","已完成","接单"]),
        (_diagram("sequence","查库存请求顺序",[_node("user","用户"),_node("service","查询服务"),_node("data","库存表")],[
          _edge("user","service","查询库存"),_edge("service","data","读取记录"),_edge("data","service","返回记录"),_edge("service","user","返回结果")]),
          ["查询库存","读取记录","返回记录","返回结果"]),
        (_diagram("gantt","交付计划",[
          _node("research","调研",start="2026-12-01",end="2026-12-03"),
          _node("build","开发",start="2026-12-04",end="2026-12-07"),
          _node("accept","验收",start="2026-12-08",end="2026-12-10")],
          [_edge("research","build","开始开发"),_edge("build","accept","开始验收")]),
          ["调研","开发","验收","2026-12-10"]),
        (_diagram("er","订单数据关系", [_node("customer","客户",attributes=[
          {"name":"客户ID","data_type":"integer","key":"primary"},{"name":"姓名","data_type":"text"}]),
          _node("order","订单",attributes=[{"name":"订单ID","data_type":"integer","key":"primary"},
          {"name":"客户ID","data_type":"integer","key":"foreign"},{"name":"金额","data_type":"decimal"}])],
          [_edge("customer","order","下单",from_cardinality="1",to_cardinality="0..*")]), ["客户","订单","客户ID","金额"]),
    ]
    groups = {"cartesian": (0, stats[:8]), "distribution": (8, stats[8:]), "engineering": (15, engineering)}
    offset, items = groups[group]
    responses, manifest = [], []
    for i, (node, needles) in enumerate(items, offset+1):
        code = f"C{i:02d}"
        headline = "单图样例 " + code
        responses.append(json.dumps({"body":headline,"component": {"type":"panel","title": node["title"],"layout": node}},
                                    ensure_ascii=False))
        manifest.append({"id":code,"kind":node["kind"],"title":node["title"],"headline":headline,"needles":needles,
                         "type":node["type"], "nodeCount":len(node.get("nodes",[])), "edgeCount":len(node.get("edges",[]))})
    return responses, manifest
