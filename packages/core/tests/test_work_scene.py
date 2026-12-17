import pytest

from yunyi_core.errors import UserError
from yunyi_core.storage import Store, message
from yunyi_core.work_scene import context, inspect, resolve


def started(db, question, run_state, kind="tool", title="search_history"):
    run = db.execute("INSERT INTO agent_run(question,state) VALUES (?,?)", (question,run_state)).lastrowid
    db.execute("INSERT INTO agent_step(run,seq,kind,title,state,call_id) VALUES (?,1,?,?,?,?)",
               (run,kind,title,run_state,"same-id"))
    return run


def test_canonical_work_scene_projects_only_its_own_turns_and_steps(tmp_path):
    store = Store(tmp_path)
    with store.connect() as db:
        root = message(db,"用户","阅读资料")
        one = started(db,root,"完成")
        first = message(db,"云仪","第一版",reply_to=root)
        unrelated = message(db,"用户","无关任务")
        edge = message(db,"用户","继续分析",status="发送中",detail={"work_scene":root})
        two = started(db,edge,"执行中",title="create_text_artifact")
        assert resolve(db,edge)["id"] == root
        assert context(db,edge,root)["已经得到的结论"][0]["摘要"] == "第一版"
        scoped = inspect(db,edge,{edge:"responding",unrelated:"responding"})
        assert {m["id"] for m in scoped["messages"]} == {root,first,edge}
        assert {p["run"] for p in scoped["progress"]} == {one,two}
        assert {s["title"] for p in scoped["progress"] for s in p["steps"]} == {"search_history","create_text_artifact"}
        assert {p["state"] for p in scoped["progress"]} == {"running","completed"}
        with pytest.raises(UserError):
            resolve(db,first)


def test_work_scene_reads_progress_in_constant_number_of_queries(tmp_path):
    store = Store(tmp_path)
    with store.connect() as db:
        root = message(db,"用户","大任务")
        started(db,root,"完成")
        for _ in range(23):
            q = message(db,"用户","一项子研究",detail={"work_scene":root})
            started(db,q,"完成")
        statements = []
        db.set_trace_callback(statements.append)
        scene = inspect(db,root,{})
        assert len(scene["progress"]) == 24
        assert len(statements) <= 7


def test_task_board_recovers_question_that_failed_before_run(tmp_path, vault):
    from support import harness

    with harness(tmp_path, vault) as (app, provider):
        choice = app.handlers["settings"]()["default"]
        config = {"name": "本地测试模型", "api": "openai", "base_url": provider.base_url}
        app.handlers["provider.save"](
            id=choice["id"], config={**config, "models": [{"id": "fake", "image_input": "unsupported"}]},
        )
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW1sAAAAASUVORK5CYII="
        question = app.handlers["chat.send"](
            text="请描述这张图。",
            attachments=[{"name": "fixture.png", "media_type": "image/png", "content_base64": png}],
        )["id"]
        assert provider.requests == []
        scene = app.handlers["runs.inspect"](question=question)["workScene"]
        failed = next(row for row in scene["messages"] if row["id"] == question)
        assert failed["status"] == "失败"
        assert "不支持图片输入" in failed["detail"]["error"]
        assert scene["progress"] == [{"question": question, "run": None, "state": "failed", "steps": []}]

        board = app.handlers["runs.overview"]()["taskBoard"]
        assert board["active"] == []
        assert [(row["question"], row["state"]) for row in board["recent"]] == [(question, "failed")]

        provider.steps.append({"kind": "text", "text": "已读取图片。"})
        app.handlers["provider.save"](
            id=choice["id"], config={**config, "models": [{"id": "fake", "image_input": "supported"}]},
        )
        retried = app.handlers["chat.retry"](id=question)
        assert retried["id"] == question
        answer = next(row for row in app.handlers["timeline"]()["messages"] if row["id"] == retried["reply_id"])
        assert answer["body"] == "已读取图片。"
        assert app.handlers["runs.overview"]()["taskBoard"] == {"active": [], "recent": []}


def test_task_board_keeps_actionable_failure_after_many_plain_answers(tmp_path, vault):
    from support import harness

    with harness(tmp_path, vault) as (app, provider):
        with app.store.connect() as db:
            failed = message(db, "用户", "需要重新尝试的工作", status="失败")
            started(db, failed, "失败")
            completed_work = message(db, "用户", "此前完成的查询", status="完成")
            started(db, completed_work, "完成")
            for index in range(42):
                question = message(db, "用户", f"普通问答 {index}", status="完成")
                db.execute("INSERT INTO agent_run(question,state) VALUES (?,?)", (question, "完成"))
                message(db, "云仪", "一般回答", reply_to=question)

        board = app.handlers["runs.overview"]()["taskBoard"]
        assert board["active"] == []
        assert {(row["question"], row["state"]) for row in board["recent"]} == {
            (failed, "failed"), (completed_work, "completed"),
        }
        assert not provider.requests
