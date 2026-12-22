import pytest
from yunyi_core.components import normalized_component
from yunyi_core.panels import validate_focus
from yunyi_core.storage import message
from yunyi_core.agent.prompt import wants_native_panel, typed_visual_kind


def example():
    return {"type":"panel","title":"参数","state":[
        {"name":"query","kind":"text","label":"搜索","default":"","maxLength":20},
        {"name":"companies","kind":"multi","label":"公司","options":[{"label":"甲","value":1},{"label":"乙","value":2}],"default":[1,2]},
        {"name":"dates","kind":"date","label":"期间","mode":"range","default":["2026-02-01","2026-02-28"]},
        {"name":"years","kind":"range","label":"区间","min":1,"max":10,"step":1,"default":[2,6]}],
        "computed":[],"layout":{"type":"vstack","children":[
            {"type":"input","bind":"query"},{"type":"multi","bind":"companies"},
            {"type":"date","bind":"dates"},{"type":"range","bind":"years"},{"type":"button","label":"提交","action":"submit"},
            {"type":"chart","kind":"line","x":{"label":"期间"},"categories":["2026-02-01","2026-02-28"],
             "series":[{"label":"甲","values":[1,4]},{"label":"乙","values":[2,5]}],"filters":[
                 {"bind":"companies","target":"series"},{"bind":"dates","target":"category"}]},
            {"type":"table","columns":["公司","数量"],"rows":[["甲","3"],["乙","6"]],
             "filters":[{"bind":"query","target":"column","column":0},{"bind":"years","target":"column","column":1}]}
        ]}}


def test_all_controls_are_registered_and_filters_preserve_source():
    part=normalized_component(example())
    assert part and len(part["state"])==4
    assert [node["type"] for node in part["layout"]["children"]]==["input","multi","date","range","button","chart","table"]
    assert part["layout"]["children"][-2]["series"][1]["values"]==[2,5]
    assert part["layout"]["children"][-1]["rows"]==[["甲","3"],["乙","6"]]


@pytest.mark.parametrize("index,value", [(0,"x"*21),(1,[1,1]),(1,[3]),(2,["2026-02-30","2026-03-01"]),(2,["2026-03-01","2026-02-01"]),(3,[6,2]),(3,[0,2]),(3,[2.5,5])])
def test_invalid_default_and_bound_node_are_rejected(index,value):
    part=example()
    part["state"][index]["default"]=value
    name=part["state"][index]["name"]
    result=normalized_component(part)
    assert result and all(x["name"]!=name for x in result["state"])
    assert all(x.get("bind")!=name for x in result["layout"]["children"])


def test_filters_and_untrusted_actions_are_rejected():
    part=example()
    part["layout"]["children"][4]["action"]="shell"
    part["layout"]["children"][-1]["filters"][0]["column"]=5
    part["computed"]=[{"name":"wrong","expr":"query + 2"}]
    result=normalized_component(part)
    assert result and result["computed"]==[]
    assert all(x["type"] not in ("button","table") for x in result["layout"]["children"])


def test_new_control_focus_revalidates_values(store):
    part=normalized_component(example())
    with store.connect() as db:
        mid=message(db,"云仪","样例",detail={"components":[part]})
        focus={"message":mid,"title":part["title"],"label":"当前参数","state":{"query":"甲","companies":[1],"dates":["2026-02-02","2026-02-28"],"years":[3,5]}}
        clean=validate_focus(db,focus)
        assert clean["state"]==focus["state"]
        assert clean["parameters"][1]["value"]==["甲"]
        for name,invalid in [("companies",[9]),("years",[5,3]),("dates",["not-a-date","2026-02-28"]),("query","x"*21)]:
            assert validate_focus(db,{**focus,"state":{**focus["state"],name:invalid}}) is None


def test_native_control_request_not_routed_to_static_chart():
    text="画一张折线图，用多选控件和区间滑块筛选数据，不联网。"
    assert wants_native_panel(text) and typed_visual_kind(text) is None
