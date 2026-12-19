import pytest
from support import harness

from yunyi_core.context_budget import ContextBudget, estimate_tokens


def test_small_window_ordinary_chat_reaches_provider(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "收到。"}],
                 context_window=8192) as (app, provider):
        app.send("你好")
        assert len(provider.requests) == 1, app.timeline()["messages"]
        assert app.timeline()["messages"][-1]["body"] == "收到。"


@pytest.mark.parametrize("api", ["openai", "anthropic"])
@pytest.mark.parametrize(("maximum", "expected"), [(10000, 10000), (6000, 6000)])
def test_output_budget_reaches_provider(tmp_path, vault, api, maximum, expected):
    with harness(tmp_path, vault, api=api, steps=[{"kind": "text", "text": "收到。"}],
                 context_window=262144, max_output_tokens=maximum) as (app, provider):
        app.send("你好")
        request = next(entry["body"] for entry in provider.requests if entry["body"].get("stream"))
        assert request.get("max_completion_tokens", request.get("max_tokens")) == expected


def test_output_exhaustion_reports_limit_on_original_question(tmp_path, vault):
    step = {"kind": "text", "text": "", "finish_reason": "length"}
    with harness(tmp_path, vault, steps=[step, step]) as (app, provider):
        app.send("演示地球自转")
        question = app.timeline()["messages"][0]
        assert question["status"] == "失败"
        assert "模型达到单次输出上限" in str(question["detail"])
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 2


def test_later_truncation_preserves_the_delivered_chart(tmp_path, vault):
    first = {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "营收",
        "layout": {"type": "chart", "kind": "bar", "title": "营收", "x": {"label": "年份"},
                   "y": {"label": "营收", "unit": "亿元"}, "categories": ["2024", "2025"],
                   "series": [{"label": "甲", "values": [10, 15]}]},
    }}
    limit = {"kind": "text", "text": "", "finish_reason": "length"}
    with harness(tmp_path, vault, steps=[first, limit, limit]) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。")
        reply = app.timeline()["messages"][-1]
        assert "已保留完成的图表" in reply["body"], reply
        assert [part["title"] for part in reply["detail"]["components"]] == ["营收"]
        requests = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(requests) == 3
        with app.store.connect() as db:
            assert db.execute("SELECT COUNT(*) FROM agent_step WHERE title='deliver_visual' AND kind='tool'").fetchone()[0] == 1


def test_context_exhaustion_after_valid_chart_keeps_it_visible(tmp_path, vault, monkeypatch):
    from pydantic_ai.exceptions import UsageLimitExceeded
    from pydantic_ai.messages import ModelRequest, ToolReturnPart
    from yunyi_core.agent.models import BudgetedModel
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda self: None)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    original = BudgetedModel.count_tokens

    async def count(model, messages, *args, **kwargs):
        if any(isinstance(part, ToolReturnPart) and part.tool_name == "deliver_visual"
               for msg in messages if isinstance(msg, ModelRequest) for part in msg.parts):
            raise UsageLimitExceeded("模拟后续推理已占满窗口")
        return await original(model, messages, *args, **kwargs)

    monkeypatch.setattr(BudgetedModel, "count_tokens", count)
    chart = {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "订单", "layout": {"type": "chart", "kind": "bar", "title": "订单",
                                   "x": {"label": "周"}, "y": {"label": "单"},
                                   "categories": ["第一周", "第二周"],
                                   "series": [{"label": "订单", "values": [3, 5]}]},
    }}
    # 32K still uses a continuing function tool; 8K has a terminal output.
    with harness(tmp_path, vault, steps=[chart], context_window=32768) as (app, provider):
        app.discovery.changed = lambda: None
        app.send("订单第一周 3 单，第二周 5 单；看看变化。")
        reply = app.timeline()["messages"][-1]
        assert "上下文容量" in reply["body"]
        assert reply["detail"]["components"][0]["layout"]["series"][0]["values"] == [3, 5]
        assert sum(bool(entry["body"].get("stream")) for entry in provider.requests) == 1


def test_shared_comparison_data_validates_each_chart(tmp_path, vault):
    charts = [
        {"title": "营收", "kind": "bar", "unit": "亿元", "series": [{"label": "甲", "values": [5, None, 9]}]},
        {"title": "净利润", "kind": "line", "unit": "亿元", "series": [{"label": "甲", "values": [1, 2]}]},
        {"title": "经营现金流", "kind": "line", "unit": "亿元", "series": [{"label": "甲", "values": [1, 3, 4]}]},
    ]
    steps = [
        {"kind": "tool", "name": "deliver_visual", "args": {"title": "财务对照", "comparison": {
            "axis": "年份", "categories": ["2023", "2024", "2025"], "charts": charts,
        }}},
        {"kind": "text", "text": "按已核验的口径展示。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        app.discovery.changed = lambda: None
        app.send("把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。")
        reply = app.timeline()["messages"][-1]
        pieces = reply["detail"]["components"]
        assert [part["title"] for part in pieces] == ["营收", "经营现金流"]
        assert pieces[0]["layout"]["series"][0]["values"] == [5, None, 9]
        assert "未能生成：净利润" in reply["body"]


def test_small_window_recall_keeps_evidence_and_reaches_provider(tmp_path, vault):
    import json

    from yunyi_core.storage import message

    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "周四十七点。"}],
                 context_window=8192) as (app, provider):
        with app.store.connect() as db:
            for turn in range(30):
                body = f"第 {turn} 次无关整理。" + "无关记录。" * 200
                reply = "已整理。"
                if turn == 2:
                    body = "云杉样本的移交时间后来怎么定的？"
                    reply = "周四十七点整，白色封套。"
                question = message(db, "用户", body)
                message(db, "云仪", reply, reply_to=question)
        app.send("云杉样本的移交时间是什么？")

        # 8K 窗口下仍能发出请求，并保留命中的旧证据而不是整条丢弃。
        # 后台提炼也会调用模型，因此按问题内容定位本轮聊天请求。
        sent = [
            json.dumps(request["body"], ensure_ascii=False)
            for request in provider.requests
            if "云杉样本的移交时间是什么" in json.dumps(request["body"], ensure_ascii=False)
        ]
        assert sent, app.timeline()["messages"]
        assert "周四十七点整" in sent[-1]


def test_mid_window_full_tools_with_long_history_reaches_provider(tmp_path, vault):
    import json

    from yunyi_core.storage import message

    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "收到。"}],
                 context_window=32768) as (app, provider):
        with app.store.connect() as db:
            for turn in range(40):
                question = message(db, "用户", f"第 {turn} 轮。" + "记录。" * 600)
                message(db, "云仪", "收到。" + "记录。" * 600, reply_to=question)
        app.send("总结一下之前的记录。")

        replies = [row for row in app.timeline()["messages"] if row["role"] == "云仪"]
        # 完整工具集的定义也要计入预算，32K 窗口下长历史不能把请求挤出上限。
        assert replies[-1]["status"] == "完成", replies[-1]
        assert any("总结一下之前的记录" in json.dumps(request["body"], ensure_ascii=False)
                   for request in provider.requests)


@pytest.mark.parametrize("window", [8192, 262144, 1048576])
def test_context_budget(window):
    default = ContextBudget(window)
    assert default.request_settings == {}
    assert default.input == window - 1024
    explicit = ContextBudget(window, 500)
    assert explicit.request_settings == {"max_tokens": 500}
    assert explicit.input == window - 500


def test_empty_output_setting_omits_limits_on_openai_wire(tmp_path, vault):
    with harness(tmp_path, vault, steps=[{"kind": "text", "text": "收到。"}]) as (app, provider):
        app.send("你好")
        assert app.timeline()["messages"][-1]["body"] == "收到。"
        request = next(entry["body"] for entry in provider.requests if entry["body"].get("stream"))
        assert "max_tokens" not in request and "max_completion_tokens" not in request


def test_empty_truncation_recovers_in_original_run(tmp_path, vault):
    truncated = {"kind": "text", "text": "", "finish_reason": "length"}
    with harness(tmp_path, vault, steps=[truncated, {"kind": "text", "text": "先展示核心结果。"}]) as (app, provider):
        app.send("把两家公司的财务信息铺满界面。")
        assert app.timeline()["messages"][-1]["body"] == "先展示核心结果。"
        streamed = [entry["body"] for entry in provider.requests if entry["body"].get("stream")]
        assert len(streamed) == 2
        assert "先交付最重要的一个可用结果" in str(streamed[1]["messages"])


def test_default_window_and_utf8_estimate():
    assert ContextBudget().window == 262144
    assert estimate_tokens("A云") == 4


@pytest.mark.parametrize("base_url", [
    "https://opencode.ai/inference/go/openai/v1",
    "https://opencode.ai/zen/go/v1",
])
def test_opencode_gateway_reads_repeated_stream_usage_as_cumulative(base_url):
    from yunyi_core.agent.models import build

    model = build("openai", base_url, "deepseek-v4.1-flash", "key")
    assert model.profile["openai_chat_streaming_repeats_usage_totals"] is True
    assert model.settings["extra_body"]["thinking"] == {"type": "enabled"}
    panel = build("openai", base_url, "deepseek-v4.1-flash", "key", native_panel=True)
    assert panel.settings["extra_body"] == {
        "thinking": {"type": "enabled"}, "response_format": {"type": "json_object"},
    }


def test_direct_provider_keeps_incremental_stream_usage():
    from yunyi_core.agent.models import build

    model = build("openai", "https://api.deepseek.com/v1", "m1", "key")
    assert model.profile["openai_chat_streaming_repeats_usage_totals"] is False


def test_request_count_prefers_provider_and_falls_back_locally(monkeypatch):
    import asyncio

    from pydantic_ai.exceptions import UsageLimitExceeded
    from pydantic_ai.messages import ModelRequest, UserPromptPart
    from pydantic_ai.models import ModelRequestParameters
    from pydantic_ai.models.test import TestModel
    from pydantic_ai.models.wrapper import WrapperModel
    from pydantic_ai.usage import RequestUsage

    from yunyi_core.agent.models import BudgetedModel

    model = BudgetedModel(TestModel(), ContextBudget(8192))
    params = ModelRequestParameters()
    short = [ModelRequest(parts=[UserPromptPart("云仪")])]
    long = [ModelRequest(parts=[UserPromptPart("云" * 4000)])]

    async def counted(*args):
        return RequestUsage(input_tokens=7)

    async def unsupported(*args):
        raise NotImplementedError

    monkeypatch.setattr(WrapperModel, "count_tokens", counted)
    assert asyncio.run(model.count_tokens(long, None, params)).input_tokens == 7
    monkeypatch.setattr(WrapperModel, "count_tokens", unsupported)
    assert asyncio.run(model.count_tokens(short, None, params)).input_tokens >= 6
    with pytest.raises(UsageLimitExceeded):
        asyncio.run(model.count_tokens(long, None, params))


def test_pre_release_store_rejects_old_model_shape_without_removing_data(store):
    from yunyi_core.errors import UserError
    from yunyi_core.storage import Store

    with store.connect() as db:
        db.execute("INSERT INTO provider VALUES ('old','old','openai','https://example.org',?)",
                   ('["model"]',))
        db.execute("DROP TABLE conversation_checkpoint")
    with pytest.raises(UserError, match="新的数据目录"):
        Store(store.path.parent)
    with store.connect() as db:
        assert db.execute("SELECT models FROM provider WHERE id='old'").fetchone()[0] == '["model"]'


def test_checkpoint_versions_and_invalidated_source(store):
    from yunyi_core import checkpoints
    from yunyi_core.storage import message

    with store.connect() as db:
        first = message(db, "用户", "先检查结果")
        parent, batch = checkpoints.next_batch(db, None, first + 1, 4096)
        assert parent is None
        assert not checkpoints.save(db, None, parent, batch,
                                    {"summary": "旧事", "sources": [999]}, "p", "m", {})
        assert checkpoints.save(db, None, parent, batch,
                                {"summary": "旧事", "sources": [first]}, "p", "m", {})
        second = message(db, "用户", "再核对条件")
        parent, batch = checkpoints.next_batch(db, None, second + 1, 4096)
        assert [r["id"] for r in batch] == [second]
        assert checkpoints.save(db, None, parent, batch,
                                {"summary": "新事", "sources": [second]}, "p", "m", {})
        head = checkpoints.latest(db, None, second + 1)
        assert (head["first_message"], head["last_message"], head["parent"]) == (first, second, parent["id"])
        db.execute("UPDATE message SET detail=? WHERE id=?", ('{"memory_sources":[999]}', first))
        assert checkpoints.latest(db, None, second + 1) is None


def test_compaction_persists_usage_and_survives_bad_model_output(store):
    import json
    from types import SimpleNamespace

    from yunyi_core import checkpoints
    from yunyi_core.storage import message, save_setting

    with store.connect() as db:
        save_setting(db, "model", {"id": "provider", "model": "selected"})
        first = message(db, "用户", "原始条件" * 200)

    def answer(prompt, provider, model, *, usage):
        assert (provider, model) == ("provider", "selected")
        assert "原始条件" in prompt
        usage.update(input_tokens=100, output_tokens=30)
        return json.dumps({"summary": "保留条件", "sources": [first]})

    providers = SimpleNamespace(context_budget=lambda db: ContextBudget(8192), answer=answer)
    assert checkpoints.compact(store, providers, None, first + 1, force=True)
    with store.connect() as db:
        head = checkpoints.latest(db, None, first + 1)
        assert (head["input_tokens"], head["output_tokens"]) == (100, 30)
        second = message(db, "用户", "另一个问题")
    providers.answer = lambda *args, **kwargs: "无效输出"
    assert not checkpoints.compact(store, providers, None, second + 1, force=True)
    with store.connect() as db:
        assert checkpoints.latest(db, None, second + 1)["id"] == head["id"]


def test_full_memory_document_preserves_revision(store):
    from yunyi_core.basic_memory import enabled_rows, memory_document, version
    from yunyi_core.storage import message

    with store.connect() as db:
        first = message(db, "用户", "周报目标")
        latest = message(db, "用户", "更新目标")
        db.execute("INSERT INTO memory(rule,enabled,source,kind) VALUES ('周报目标',1,?,'goal')",
                   (first,))
        db.execute("UPDATE memory SET rule='周报简短',source=? WHERE source=?", (latest, first))
        assert memory_document(enabled_rows(db)) == {"goal": [[latest, "周报简短"]]}
        assert version(db) == 2
        revision = db.execute("SELECT source,rule FROM memory_revision").fetchone()
        assert tuple(revision) == (first, "周报目标")


@pytest.mark.parametrize("window", [8192, 32768])
@pytest.mark.parametrize("valid", [True, False])
def test_small_model_can_choose_a_checked_chart_without_being_asked(tmp_path, vault, monkeypatch, window, valid):
    import json

    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda self: None)
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    layout = {
        "type": "chart", "kind": "line", "title": "两组变化",
        "x": {"label": "年度"}, "y": {"label": "数值"},
        "categories": ["2022", "2023"],
        "series": [{"label": "甲", "values": [10, 15] if valid else [10, 15, 20]},
                   {"label": "乙", "values": [20, 25]}],
    }
    args = {"title": "两组变化", "layout": layout}
    if window == 8192:
        args["summary"] = "以上是对照结果。"
    steps = [{"kind": "tool", "name": "deliver_visual", "args": args},
             {"kind": "text", "text": "以上是对照结果。"}]
    with harness(tmp_path, vault, steps=steps, context_window=window) as (app, provider):
        app.discovery.changed = lambda: None
        app.handlers["chat.send"](text="比较甲乙两组，甲在2022年是10、2023年是15，乙分别是20和25。")
        wire = [row["body"] for row in provider.requests if row["body"].get("stream")]
        assert len(wire) == (1 if window == 8192 and valid else 2)
        tool = next(tool["function"] for tool in wire[0]["tools"] if tool["function"]["name"] == "deliver_visual")
        expected_fields = {"title", "layout", "summary"} if window == 8192 else {"title", "layout"}
        assert set(tool["parameters"]["properties"]) == expected_fields
        assert any(t["function"]["name"] == "read_history" for t in wire[0]["tools"])
        assert len(json.dumps(tool, ensure_ascii=False).encode()) < 1000
        reply = app.handlers["timeline"]()["messages"][-1]
        assert "以上是对照结果。" in reply["body"]
        parts = reply["detail"].get("components", [])
        assert bool(parts) is valid
        if valid:
            assert parts[0]["layout"]["series"][0]["values"] == [10, 15]
        else:
            retry_messages = json.dumps(wire[1]["messages"], ensure_ascii=False)
            assert "已校验并交付" not in retry_messages
            if window == 8192:
                assert "统计图未通过校验" in retry_messages


def test_budget_counts_duplicate_standing_instructions_only_once():
    from pydantic_ai.messages import ModelRequest, SystemPromptPart, UserPromptPart
    from yunyi_core.agent.models import message_bytes

    first = "长期指令" * 1000
    other = "不同指令" * 1000
    latest = ModelRequest(parts=[UserPromptPart("第二问")], instructions=first)
    payload = [UserPromptPart("第一问"), SystemPromptPart("前段独立系统提示仍要计费")]
    duplicate = message_bytes([ModelRequest(parts=payload, instructions=first), latest])
    unique = message_bytes([ModelRequest(parts=payload, instructions=other), latest])
    assert unique - duplicate >= len(first.encode())
    without_inline_system = message_bytes([
        ModelRequest(parts=payload[:1], instructions=first), latest,
    ])
    assert duplicate > without_inline_system
