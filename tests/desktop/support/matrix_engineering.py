"""可复验的工程组合样例；不调用外网或修改用户项目。"""

import json


def _node(id, label, **fields):
    return {"id": id, "label": label, **fields}


def _edge(source, target, label, **fields):
    return {"from": source, "to": target, "label": label, **fields}


def _diagram(kind, title, nodes, edges, **fields):
    return {"type": "diagram", "kind": kind, "title": title, "nodes": nodes, "edges": edges, **fields}


def _reply(title, body, tail, *children):
    return json.dumps({
        "body": body,
        "component": {"type": "panel", "title": title,
                      "layout": {"type": "vstack", "children": list(children)}},
        "tail": tail,
    }, ensure_ascii=False)


def replies():
    return [
        _reply(
            "报销操作指引", "先核对附件，齐全才进入审核。", "缺少附件时先补齐，不要重复提交。",
            _diagram("flow", "报销审核流程", [
                _node("submit", "准备报销", shape="terminal"),
                _node("check", "凭证齐全？", shape="decision"),
                _node("fix", "补齐凭证"), _node("audit", "提交审核", shape="terminal"),
            ], [
                _edge("submit", "check", "核对"), _edge("check", "fix", "否"),
                _edge("fix", "check", "重新核对"), _edge("check", "audit", "是"),
            ]),
            {"type": "group", "title": "按顺序操作", "children": [
                {"type": "disclosure", "items": [
                    {"label": "核对凭证清单", "detail": "逐项确认发票、行程单与报销金额一致。"},
                    {"label": "提交审核", "detail": "用同一张报销单提交，等待审核结果。"},
                ]},
            ]},
        ),
        _reply(
            "查询链路设计", "先分清职责，再沿一次查询看控制流。", "架构图说明归属，流程图说明单次请求顺序。",
            _diagram("architecture", "查询服务分层", [
                _node("ui", "桌面界面", group="entry"),
                _node("api", "查询服务", group="service"),
                _node("store", "本地数据库", group="storage"),
            ], [_edge("ui", "api", "提交查询"), _edge("api", "store", "读取数据")],
                groups=[_node("entry", "接入层"), _node("service", "服务层"), _node("storage", "数据层")]),
            _diagram("flow", "订单请求流程", [
                _node("start", "用户选择时间", shape="terminal"), _node("fetch", "按时间查询"),
                _node("finish", "返回订单摘要", shape="terminal"),
            ], [_edge("start", "fetch", "发起"), _edge("fetch", "finish", "汇总")]),
        ),
        _reply(
            "导出生命周期", "状态图负责解释何时结束，时序图负责解释谁发消息。", "状态变化以任务回执为准。",
            _diagram("state", "导出任务状态", [
                _node("queued", "已排队", shape="initial"), _node("running", "执行中"),
                _node("success", "已完成", shape="final"),
            ], [_edge("queued", "running", "领取任务"), _edge("running", "success", "写入完成")]),
            _diagram("sequence", "导出消息时序", [
                _node("desktop", "桌面"), _node("worker", "执行器"), _node("disk", "本地文件"),
            ], [
                _edge("desktop", "worker", "开始导出"), _edge("worker", "disk", "写入文件"),
                _edge("disk", "worker", "确认写入"), _edge("worker", "desktop", "发送完成回执并保留原始任务编号供后续核对"),
            ]),
        ),
        _reply(
            "交付排程与里程碑", "联调结束后才进行交付验收。", "日期为样例；同日开始和结束计为一天。",
            _diagram("gantt", "交付排程", [
                _node("schema", "冻结协议", start="2026-12-06", end="2026-12-06", progress=100),
                _node("test", "联调验证", start="2026-12-07", end="2026-12-09", progress=50),
                _node("ship", "完成验收", start="2026-12-10", end="2026-12-10", progress=0),
            ], [_edge("schema", "test", "协议冻结后"), _edge("test", "ship", "通过联调后")]),
            {"type": "group", "title": "关键里程碑", "children": [
                {"type": "timeline", "items": [
                    {"time": "12 月 6 日", "label": "协议定版", "detail": "固定数据口径。"},
                    {"time": "12 月 10 日", "label": "验收交付", "detail": "核对截图与结果。"},
                ]},
            ]},
        ),
        _reply(
            "订单模型说明", "一个客户可以有多条订单，用外键对应客户。", "字段表保留关系图之外的字段约束。",
            _diagram("er", "客户订单实体关系", [
                _node("customer", "客户", attributes=[
                    {"name": "id", "data_type": "integer", "key": "primary"},
                    {"name": "name", "data_type": "text"},
                ]),
                _node("order", "订单", attributes=[
                    {"name": "id", "data_type": "integer", "key": "primary"},
                    {"name": "customer_id", "data_type": "integer", "key": "foreign"},
                    {"name": "amount", "data_type": "decimal"},
                ]),
            ], [_edge("customer", "order", "下单", from_cardinality="1", to_cardinality="0..*")]),
            {"type": "table", "title": "订单字段说明", "columns": ["字段", "类型", "约束"],
             "rows": [["id", "integer", "主键"], ["customer_id", "integer", "必填，引用客户"],
                      ["amount", "decimal", "大于等于零"]]},
        ),
        _reply(
            "报名漏斗与流程", "最大的流失发生在确认环节。", "各阶段取同一批报名者，人数不是累计值。",
            _diagram("flow", "开放日报名流程", [
                _node("signup", "提交报名", shape="terminal"), _node("confirm", "确认名额"),
                _node("attend", "到场签到", shape="terminal"),
            ], [_edge("signup", "confirm", "收到回执"), _edge("confirm", "attend", "携回执到场")]),
            {"type": "chart", "kind": "funnel", "title": "开放日阶段转化", "x": {"label": "阶段"},
             "y": {"label": "人数", "unit": "人"}, "categories": ["报名", "确认", "到场"],
             "series": [{"label": "人数", "values": [120, 72, 63]}]},
        ),
        _reply(
            "多方交付", "一个短消息回路配一个跨年的交付计划。", "长排程以实际日期为准。",
            _diagram("sequence", "四方交付时序", [
                _node("desk", "桌面"), _node("queue", "调度"), _node("worker", "执行器"), _node("disk", "文件"),
            ], [_edge("desk", "queue", "派单"), _edge("queue", "worker", "开始"), _edge("worker", "disk", "保存")]),
            _diagram("gantt", "跨年交付计划", [
                _node("build", "开发", start="2026-12-28", end="2027-01-18"),
                _node("ship", "交付", start="2027-01-19", end="2027-01-25"),
            ], [_edge("build", "ship", "验收之后")]),
        ),
    ]
