"""Synthetic data only: the same declared filter applies to charts and tables."""
def panel():
    opts = [{"value": 1, "label": "甲"}, {"value": 2, "label": "乙"}]
    days = ["2026-01-01", "2026-02-01", "2026-03-01"]
    return {"type": "panel", "title": "样例交互分析", "state": [
        {"name": "query", "kind": "text", "label": "搜索公司", "default": "", "maxLength": 30},
        {"name": "companies", "kind": "multi", "label": "公司", "default": [1, 2], "options": opts, "required": True},
        {"name": "dates", "kind": "date", "label": "日期范围", "mode": "range", "default": [days[0], days[2]]},
        {"name": "years", "kind": "range", "label": "编号区间", "default": [1, 3], "min": 1, "max": 3, "step": 1},
        {"name": "mode", "kind": "select", "label": "倍率", "default": 1, "options": [{"value":1,"label":"原始"},{"value":2,"label":"双倍"}]},
        {"name": "show", "kind": "boolean", "label": "启用加成", "default": False},
    ], "computed": [{"name": "result", "expr": "mode * if(show, 20, 10)"}],
    "layout": {"type":"vstack","children":[
        {"type":"row","share":7,"children":[
            {"type":"chart","kind":"line","title":"按日期比较","x":{"label":"日期"},"y":{"label":"数量"},
             "categories":days,"series":[{"label":"甲","values":[10,20,30]},{"label":"乙","values":[5,10,15]}],
             "filters":[{"bind":"companies","target":"series"},{"bind":"dates","target":"category"}]},
            {"type":"group","title":"筛选与参数","children":[
                {"type":"input","bind":"query"},{"type":"text","text":"关键词：","bind":"query","role":"caption"},{"type":"multi","bind":"companies"},{"type":"date","bind":"dates"},
                {"type":"range","bind":"years"},{"type":"select","bind":"mode","variant":"segmented"},
                {"type":"toggle","bind":"show","variant":"checkbox"},{"type":"metric","label":"倍率结果","value":{"expr":"result"}},
            ]}
        ]},
        {"type":"table","title":"明细","columns":["公司","日期","编号","数量"],"rows":[
            ["甲",days[0],"1","10"],["甲",days[1],"2","20"],["甲",days[2],"3","30"],
            ["乙",days[0],"1","5"],["乙",days[1],"2","10"],["乙",days[2],"3","15"]],
            "filters":[{"bind":"query","target":"column","column":0},{"bind":"companies","target":"column","column":0},
                       {"bind":"dates","target":"column","column":1},{"bind":"years","target":"column","column":2}]},
        {"type":"row","children":[{"type":"button","label":"恢复默认","action":"reset"},
            {"type":"button","label":"应用条件","action":"apply"},{"type":"button","label":"继续分析","action":"submit"}]},
    ]}}
