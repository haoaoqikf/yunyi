import pytest

from yunyi_core.direct_charts import compile_direct_charts


@pytest.mark.parametrize("text", [
    "周一12单、周二18单、周三24单，画柱状图",
    "周一12单、周二18单、周三24单画成一张柱状图",
    "周一12单、周二18单、周三24单，画柱状图，不联网",
    "只用我给的数据，周一12单，周二18单，周三24单，画柱状图",
    "不联网。用柱状图展示周一12单、周二18单、周三24单。",
    "请帮我用一张柱状图呈现周一:12单、周二:18单、周三:24单。不要查外部资料。",
])
def test_direct_chart_keeps_original_points_without_external_data(text):
    [panel] = compile_direct_charts(text)
    chart = panel["layout"]
    assert chart["kind"] == "bar"
    assert chart["categories"] == ["周一", "周二", "周三"]
    assert chart["series"][0]["values"] == [12, 18, 24]
    assert chart["y"]["unit"] == "单"


def test_multiple_charts_preserve_order_metric_unit_sign_and_date_labels():
    panels = compile_direct_charts(
        "用柱状图展示损益：2023年-12.5万元、2024年18.25万元；"
        "用折线图展示增长：2023年０％、2024年６．５％。"
    )
    assert [p["title"] for p in panels] == ["损益", "增长"]
    charts = [p["layout"] for p in panels]
    assert [c["kind"] for c in charts] == ["bar", "line"]
    assert [c["y"]["unit"] for c in charts] == ["万元", "%"]
    assert [c["categories"] for c in charts] == [["2023年", "2024年"]] * 2
    assert [c["series"][0]["values"] for c in charts] == [[-12.5, 18.25], [0, 6.5]]


@pytest.mark.parametrize("text", [
    "对比两家公司的现金流，选几张适合的图。",
    "用饼图展示周一12单、周二18单",
    "用柱状图展示周一12单、周二18单。再联网查第三天",
    "请查找某公司订单量再画图：周一12单、周二18单",
    "联网。周一12单、周二18单，画柱状图",
    "周一12单、周二18件，画柱状图",
    "周一12单、周一18单，画柱状图",
    "12、18、24，画柱状图",
    "周一12单、周二、周三24单，画柱状图",
    "周一12单、周二18单，画柱状图，另给我写一封信",
    "用柱状图展示销售：周一12单、周二18单；用折线图展示退货：周一2单、周二未知",
    "用柱状图展示甲0.1234567890129、乙18",
    "用柱状图展示甲?12、乙18",
    "用柱状图展示周一12-18单、周二20单",
    "用柱状图展示周一12 -18单、周二20单",
    "用柱状图展示周一12 - 18单、周二20单",
    "用柱状图展示周一12 −18单、周二20单",
    "用柱状图展示周一大约12单、周二18单",
    "用柱状图展示合计12、甲18",
    "用柱状图展示甲12、乙18。未标注单位按美元换算",
])
def test_partial_or_ambiguous_chart_request_is_not_silently_changed(text):
    assert compile_direct_charts(text) is None


def test_chart_request_with_spaced_range_does_not_publish_invented_point(tmp_path, vault, monkeypatch):
    from support import harness
    from yunyi_core.agent.runtime import Outcome
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        received = []

        def semantic_answer(_id, prompt, **_kwargs):
            received.append(prompt)
            return Outcome(text="周一的 12 到 18 元是区间，还是只有一个读数？")

        app.chat.runtime.answer = semantic_answer

        def send(text):
            sent = app.handlers["chat.send"](text=text)
            return next(row for row in app.handlers["timeline"]()["messages"] if row["reply_to"] == sent["id"])

        for item in ("周一12 -18元", "周一12 - 18元", "周一12 −18元"):
            reply = send(f"用柱状图展示{item}、周二20元，不联网。")
            assert not reply["detail"].get("components")
            assert "是区间" in reply["body"]
            assert item in received[-1]

        assert len(received) == 3
        quick = send("用柱状图展示周一 -18元、订单A1: -11元、周二0元，不联网。")
        [part] = quick["detail"]["components"]
        assert part["layout"]["categories"] == ["周一", "订单A1", "周二"]
        assert part["layout"]["series"][0]["values"] == [-18, -11, 0]
        assert len(received) == 3
        assert not provider.requests
