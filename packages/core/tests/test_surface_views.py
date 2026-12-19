"""四类视图实例：数据由核心查询构造，模型只决定展示哪一份。"""

import json
from pathlib import Path

import pytest

from support import harness
from yunyi_core.surfaces import MODELS
from yunyi_core.execution_trust import CAPABILITIES


def surface(data, kind):
    return [s for s in data["surfaces"] if s["kind"] == kind]


def ask(app, provider, name, args, text="好的。"):
    provider.steps.extend(
        [{"kind": "tool", "name": name, "args": args}, {"kind": "text", "text": text}]
    )
    app.handlers["chat.send"](text="看看这些")
    return app.handlers["timeline"]()


def test_every_protocol_kind_has_a_core_model():
    schema = json.loads(
        (Path(__file__).parents[2] / "protocol/schemas/v1.json").read_text(
            encoding="utf-8"
        )
    )
    kinds = set(schema["definitions"]["surfaceKind"]["enum"])
    assert set(MODELS) == kinds


def test_list_items_opens_a_bounded_table(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            for index in range(25):
                db.execute(
                    "INSERT INTO item(id,reason,state) VALUES (?,?,?)",
                    (f"demo/repo#{index}", "等待评审", "关注"),
                )
        data = ask(app, provider, "list_items", {})
        tables = surface(data, "table")
        assert len(tables) == 1
        table = tables[0]["payload"]
        assert table["columns"] == ["事项", "原因", "状态"]
        assert len(table["rows"]) == 20
        assert table["truncated"] is True
        assert table["rows"][0][0].startswith("demo/repo#")


def test_task_overview_lists_other_active_runs_not_the_viewing_question(tmp_path, vault):
    from yunyi_core.storage import message

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            active = message(db, "用户", "正在整理资料", status="发送中")
            db.execute("INSERT INTO agent_run(question,state) VALUES (?,?)", (active, "执行中"))
            complete = message(db, "用户", "已经完成的事项")
            db.execute("INSERT INTO agent_run(question,state) VALUES (?,?)", (complete, "完成"))
        data = ask(app, provider, "show_tasks", {})
        overviews = surface(data, "tasks")
        assert len(overviews) == 1
        items = overviews[0]["payload"]["items"]
        assert [item["label"] for item in items] == ["正在整理资料"]
        assert overviews[0]["message"] == next(row["id"] for row in data["messages"] if row["body"] == "看看这些")
        tasks = app.handlers["runs.overview"]()["taskBoard"]
        assert [item["question"] for item in tasks["active"]] == [active]
        assert tasks["recent"] == []


@pytest.mark.parametrize(("relative", "absolute_input"), [
    ("说明.txt", False), ("资料/说明.txt", False), ("资料/说明.txt", True),
])
def test_file_card_shows_metadata_only(tmp_path, vault, relative, absolute_input):
    work = tmp_path / "work"
    target = work / relative
    target.parent.mkdir(parents=True)
    (work / "说明.txt").write_text("同名但大小不同。", encoding="utf-8")
    target.write_text("五个字符。", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})
        data = ask(app, provider, "show_file", {"path": str(target) if absolute_input else relative})
        files = surface(data, "file")
        assert len(files) == 1
        payload = files[0]["payload"]
        assert payload["name"] == "说明.txt"
        assert payload["path"] == relative
        assert payload["size"] == target.stat().st_size
        assert files[0]["actions"] == []


def test_file_card_refuses_paths_outside_the_workspace(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    outside = tmp_path / "outside.txt"
    outside.write_text("外部", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})
        data = ask(app, provider, "show_file", {"path": "../outside.txt"})
        assert surface(data, "file") == []
        assert data["messages"][-1]["body"] == "好的。"


def test_semantic_history_is_view_only_and_not_its_own_search_result(tmp_path, vault):
    from yunyi_core.storage import message

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            question = message(db, "用户", "青屿实验的结果")
            message(db, "云仪", "实验原答复。", reply_to=question)
        provider.steps.extend([
            {"kind": "tool", "name": "present_workspace", "args": {"view": "history", "query": "青屿实验"}},
            {"kind": "text", "text": "已发出请求，等待前端展现。"},
        ])
        result = app.handlers["chat.send"](text="翻出之前聊青屿实验的原话")
        assert result["workspace_view"] == "history"
        assert result["workspace_history_query"] == "青屿实验"
        rows = app.handlers["timeline"]()["messages"]
        assert next(row for row in rows if row["id"] == result["id"])["detail"]["navigation"] == "view"
        assert next(row for row in rows if row["reply_to"] == result["id"])["body"] == ""
        hits = app.handlers["history.search"](query="青屿实验")["history"]["items"]
        assert [hit["id"] for hit in hits] == [question]
        tasks = app.handlers["runs.overview"]()["taskBoard"]
        assert tasks == {"active": [], "recent": []}


def test_task_board_keeps_work_and_failure_even_if_a_view_was_opened(tmp_path, vault):
    from yunyi_core.storage import message

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            failed = message(db, "用户", "视图后没有完成", status="失败", detail={"navigation": "view"})
            run = db.execute("INSERT INTO agent_run(question,state) VALUES (?,?)", (failed, "失败")).lastrowid
            db.execute("INSERT INTO agent_step(run,seq,kind,title,state) VALUES (?,1,'tool','present_workspace','完成')", (run,))
        provider.steps.extend([
            {"kind": "tool", "name": "list_items", "args": {}},
            {"kind": "tool", "name": "present_workspace", "args": {"view": "history", "query": "青屿实验"}},
            {"kind": "text", "text": "已查看。"},
        ])
        result = app.handlers["chat.send"](text="查出关注事项，再打开历史记录")
        assert result["workspace_view"] == "history"
        mixed = result["id"]
        tasks = app.handlers["runs.overview"]()["taskBoard"]
        assert {(item["question"], item["state"]) for item in tasks["recent"]} == {
            (mixed, "completed"), (failed, "failed"),
        }


def test_semantic_extension_keeps_the_actual_answer(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "tool", "name": "present_workspace", "args": {"view": "extend_current"}},
            {"kind": "text", "text": "补充说明：起点不相同。"},
        ])
        result = app.handlers["chat.send"](text="这里哪里不一样？")
        assert result["workspace_view"] == "extend_current"
        assert app.handlers["timeline"]()["messages"][-1]["body"] == "补充说明：起点不相同。"


def test_history_search_finds_unicode_questions_answers_and_filenames(tmp_path, vault):
    from yunyi_core.storage import message

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            ask_id = message(db, "用户", "MÜNCHEN 路线")
            ascii_id = message(db, "用户", "ASCII 记录")
            answer_id = message(db, "用户", "找研究资料")
            message(db, "云仪", "目录里有一条 Straße", reply_to=answer_id)
            long_answer_id = message(db, "用户", "查较长的内容")
            message(db, "云仪", "ß" * 210 + " NORTH 原文", reply_to=long_answer_id)
            file_id = message(db, "用户", "登记一份附件")
        filename = "ÉTUDE.TXT"
        app.resources.register_for_message(file_id, b"fixture", filename)

        for query, id, match, original in (
            ("münchen", ask_id, "question", "MÜNCHEN 路线"),
            ("münchen 路线", ask_id, "question", "MÜNCHEN 路线"),
            ("ascii", ascii_id, "question", "ASCII 记录"),
            ("strasse", answer_id, "answer", "目录里有一条 Straße"),
            ("étude.txt", file_id, "file", filename),
            ("e\u0301tude.txt", file_id, "file", filename),
        ):
            items = app.handlers["history.search"](query=query)["history"]["items"]
            assert [(item["id"], item["match"], item["excerpt"]) for item in items] == [
                (id, match, original),
            ], query
        hit, = app.handlers["history.search"](query="north")["history"]["items"]
        assert hit["id"] == long_answer_id
        assert hit["excerpt"].startswith("…")
        assert hit["excerpt"].endswith("NORTH 原文")
        assert provider.requests == []


def test_history_marks_clipped_answer_with_its_own_original_reply(tmp_path, vault):
    from yunyi_core.errors import UserError
    from yunyi_core.service import Service
    from yunyi_core.storage import message

    app = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        with app.store.connect() as db:
            first = message(db, "用户", "大报告第一次")
            answer = "报告正文" + "甲" * 20000 + "末尾原文：北门保留。"
            original = message(db, "云仪", answer, reply_to=first, detail={"structured": 42})
            second = message(db, "用户", "确认简短结论")
            newest = message(db, "云仪", "新的结论", reply_to=second, detail={"structured": 42})

        turns = app.handlers["history.inspect"](kind="structured", id=42)["historyDetail"]["items"]
        short, long = turns
        assert short["answer"] == "新的结论"
        assert "answer_preview" not in short
        assert long["answer"] == answer[:20000]
        assert long["answer_preview"] == original
        assert original != newest
        assert app.handlers["history.answer_body"](id=long["answer_preview"]) == {
            "answerBody": {"id": original, "body": answer},
        }
        with pytest.raises(UserError, match="历史回答已找不到"):
            app.handlers["history.answer_body"](id=first)
    finally:
        app.close()


def test_history_quotes_question_when_search_terms_are_reordered(tmp_path, vault):
    from yunyi_core.service import Service
    from yunyi_core.storage import message

    app = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
    try:
        title = "盐港的新一轮预算核对路线"
        with app.store.connect() as db:
            q = message(db, "用户", title)
            message(db, "云仪", "相关内容已经整理。", reply_to=q)
            a = message(db, "用户", "打开旧资料")
            message(db, "云仪", "原始资料含盐港与路线。", reply_to=a)
        hits = app.handlers["history.search"](query="路线 盐港")["history"]["items"]
        by_id = {hit["id"]: hit for hit in hits}
        assert (by_id[q]["match"], by_id[q]["excerpt"]) == ("question", title)
        assert (by_id[a]["match"], by_id[a]["excerpt"]) == ("answer", "原始资料含盐港与路线。")
        original, = app.handlers["history.search"](query="预算核对路线")["history"]["items"]
        assert original["match"] == "question"
    finally:
        app.close()
