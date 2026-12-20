import json
import time

from support import harness
from yunyi_core.agent.visual_delivery import progressive_chart_group
from yunyi_core.visual_reply import VisualDraft


def payload():
    charts = [
        {"title":name, "kind":"bar", "unit":"件", "axis":"q", "series":[{"label":name,"values":vals}]}
        for name, vals in [("产量",[12,18]), ("损耗",[7,5]), ("检验",[18,25])]
    ]
    axes = [{"key":"q","label":"季度","categories":["Q1","Q2"]}]
    sections = [{"heading":"产量趋势","figures":["产量"],"layout":"lead","takeaway":"产量增加"},
                {"heading":"其他观测","figures":["损耗","检验"],"layout":"pair"}]
    return {"summary":"产量有增长。","axes":axes,"sections":sections,"charts":charts}


def chunks():
    fields = payload()
    charts = fields.pop("charts")
    prefix = json.dumps(fields, ensure_ascii=False)[:-1] + ', "charts": ['
    first, second, third = [json.dumps(chart, ensure_ascii=False) for chart in charts]
    return [prefix + first[:-1], first[-1:] + ",", second + "," + third + "] }"]


def test_incremental_boundaries_and_validation():
    draft = VisualDraft("chart_group")
    first, second, third = chunks()
    draft.feed(first)
    assert progressive_chart_group(draft.completed_batch_fields())[1] == []
    draft.feed(second)
    body, parts = progressive_chart_group(draft.completed_batch_fields())
    assert [p["title"] for p in parts] == ["产量"]
    assert '"figures": ["损耗", "检验"]' in body
    draft.feed(third)
    _, complete = progressive_chart_group(draft.completed_batch_fields())
    assert complete[0] == parts[0]
    assert len(complete) == 3
    invalid = payload()
    invalid["charts"][0]["series"][0]["values"] = [99]
    assert [p["title"] for p in progressive_chart_group(invalid)[1]] == ["损耗","检验"]
    del invalid["sections"]
    assert progressive_chart_group(invalid) is None


def test_http_batch_shows_first_valid_chart_before_upstream_sends_rest(tmp_path, vault):
    frames = []
    observed = []

    def advance(index):
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            counts = [len(frame["components"]) for frame in frames if "产量有增长" in frame["body"]]
            if index == 1 and counts and counts[-1] == 0:
                observed.append(0)
                return True
            if index >= 2 and 1 in counts:
                observed.append(1)
                return True
            time.sleep(.01)
        return True

    step = {"kind":"gated_tool","name":"deliver_chart_group","fragments":chunks(),"await_advance":advance}
    with harness(tmp_path, vault, steps=[step]) as (app, provider):
        app.chat.emit = lambda name, value: frames.append(value) if name == "chat.stream" else None
        app.discovery.changed = lambda: None
        app.send("不联网。用虚构材料分析设备，分别做三张柱状图，Q1 / Q2：产量 12 / 18 件，损耗 7 / 5 件，检验 18 / 25 件；保留说明。")
        assert observed == [0, 1, 1], observed
        reply = app.timeline()["messages"][-1]
        assert [p["title"] for p in reply["detail"]["components"]] == ["产量", "损耗", "检验"]
        earlier = next(f for f in frames if len(f["components"]) == 1)
        assert earlier["components"][0]["layout"]["series"] == reply["detail"]["components"][0]["layout"]["series"]
        assert len(provider.requests) == 1


def test_known_metric_retry_mentions_only_missing_and_preserves_first(tmp_path, vault):
    request = ("只用以下数据，不联网。画三张柱状图。"
               "2023/2024 年，产量 12/18 件，损耗 7/5 件，检验 18/25 件。")

    def output(names):
        return {"kind":"tool","name":"deliver_chart_group","args":{
            "summary":"先读有证据的部分。","sections":None,
            "charts":[{"title":name,"metric":name,"kind":"bar"} for name in names],
        }}

    with harness(tmp_path, vault, steps=[output(["产量","损耗","不存在"]),output(["产量","检验"])]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send(request)
        result = app.timeline()["messages"][-1]
        assert [p["title"] for p in result["detail"]["components"]] == ["产量", "损耗", "检验"]
        assert result["detail"]["components"][0]["layout"]["series"][0]["values"] == [12,18]
        requests = [r["body"] for r in provider.requests if r["body"].get("stream")]
        assert len(requests) == 2
        assert "本轮只补这些原指标名：检验" in json.dumps(requests[1]["messages"],ensure_ascii=False)


def test_http_batch_projects_skeleton_regions_before_receiving_a_chart(tmp_path, vault):
    fields = payload()
    titles = [chart["title"] for chart in fields["charts"]]
    fields["sections"] = [{"heading": "离线统计", "figures": titles, "skeleton": "focus",
                           "takeaway": "先看产量。"}]
    charts = fields.pop("charts")
    prefix = json.dumps(fields, ensure_ascii=False)[:-1] + ","
    fragments = [prefix, '"charts":' + json.dumps(charts, ensure_ascii=False) + "}"]
    frames, observed = [], []

    def advance(index):
        if index != 1:
            return True
        end = time.monotonic() + 4
        while time.monotonic() < end:
            for frame in frames:
                if '"skeleton": "focus"' in frame["body"] and not frame["components"]:
                    observed.append(True)
                    return True
            time.sleep(.01)
        return True

    tool = {"kind":"gated_tool","name":"deliver_chart_group","fragments":fragments,"await_advance":advance}
    with harness(tmp_path, vault, steps=[tool]) as (app, provider):
        app.chat.emit = lambda name, value: frames.append(value) if name == "chat.stream" else None
        app.discovery.changed = lambda: None
        app.send("不联网。按 Q1/Q2 的虚构示例画三张柱状图：产量12/18件，损耗7/5件，检验18/25件，重点看产量。")
        assert observed, "The authored skeleton must arrive before the gated chart payload"
        assert len(provider.requests) == 1
        answer = app.timeline()["messages"][-1]
        assert [card["title"] for card in answer["detail"]["components"]] == titles
