"""Canonical engineering diagrams for the 21-kind pair matrix."""


def _node(id, label, **fields):
    return {"id": id, "label": label, **fields}


def _edge(source, target, label, **fields):
    return {"from": source, "to": target, "label": label, **fields}


def _diagram(kind, title, nodes, edges, **fields):
    return {"type": "diagram", "kind": kind, "title": title, "nodes": nodes, "edges": edges, **fields}


def figures():
    return {
        "flow": _diagram("flow", "工单分派流程", [
            _node("open", "提交工单", shape="terminal"),
            _node("check", "资料齐全？", shape="decision"), _node("fix", "补充资料"),
            _node("dispatch", "分派处理", shape="terminal"),
        ], [_edge("open", "check", "校验"), _edge("check", "fix", "否"),
            _edge("check", "dispatch", "是"), _edge("fix", "check", "复核")]),
        "architecture": _diagram("architecture", "工单查询分层", [
            _node("ui", "工作台", group="entry"), _node("service", "查询服务", group="api"),
            _node("store", "工单存储", group="storage"),
        ], [_edge("ui", "service", "提交筛选"), _edge("service", "store", "读取工单")],
            groups=[_node("entry", "接入层"), _node("api", "服务层"), _node("storage", "存储层")]),
        "state": _diagram("state", "工单处理状态", [
            _node("new", "待分派", shape="initial"), _node("active", "处理中"),
            _node("closed", "已关闭", shape="final"),
        ], [_edge("new", "active", "领取"), _edge("active", "closed", "确认完成")]),
        "sequence": _diagram("sequence", "工单回执时序", [
            _node("desk", "工作台"), _node("service", "工单服务"), _node("mail", "通知服务"),
        ], [_edge("desk", "service", "提交完成"), _edge("service", "mail", "登记通知"),
            _edge("mail", "service", "确认登记"), _edge("service", "desk", "返回回执")]),
        "gantt": _diagram("gantt", "工单改版排期", [
            _node("requirements", "确认需求", start="2026-12-06", end="2026-12-06", progress=100),
            _node("build", "实现与联调", start="2026-12-07", end="2026-12-09", progress=50),
            _node("review", "验收交付", start="2026-12-10", end="2026-12-10", progress=0),
        ], [_edge("requirements", "build", "开始联调"), _edge("build", "review", "交付验收")]),
        "er": _diagram("er", "客户与工单实体关系", [
            _node("customer", "客户", attributes=[
                {"name": "id", "data_type": "integer", "key": "primary"},
                {"name": "name", "data_type": "text"},
            ]),
            _node("ticket", "工单", attributes=[
                {"name": "id", "data_type": "integer", "key": "primary"},
                {"name": "customer_id", "data_type": "integer", "key": "foreign"},
                {"name": "subject", "data_type": "text"},
            ]),
        ], [_edge("customer", "ticket", "提交", from_cardinality="1", to_cardinality="0..*")]),
    }
