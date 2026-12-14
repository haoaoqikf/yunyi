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
