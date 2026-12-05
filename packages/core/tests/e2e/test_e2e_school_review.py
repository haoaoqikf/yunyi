import base64
import json
import runpy
import sys
from contextlib import contextmanager
from pathlib import Path

import pytest

from e2e.harness import CoreError, CoreProcess, Harness

DESKTOP_TESTS = Path(__file__).resolve().parents[4] / "tests/desktop"
MAKER = DESKTOP_TESTS / "scenarios/school-fixtures.py"


@contextmanager
def running(data_dir):
    # Real JSON-lines and persistent databases; only the test-owned planner is injected.
    core = CoreProcess(data_dir)
    core.command = [sys.executable, str(DESKTOP_TESTS / "support/roles-core.py")]
    harness = Harness(core, None, None, None, data_dir, data_dir)
    try:
        core.start()
        yield harness
    finally:
        core.stop()


def state(projection):
    return projection.get("state", projection)


def test_school_review_locks_staging_dedup_constraint_and_restart(tmp_path):
    source_dir = tmp_path / "inputs"
    runpy.run_path(str(MAKER))["create"](source_dir)
    original = {path.name: path.read_bytes() for path in source_dir.glob("*")}
    uploads = [
        {"name": name, "content_base64": base64.b64encode(data).decode("ascii")}
        for name, data in sorted(original.items())
    ]
    with running(tmp_path / "test-core") as harness:
        def current(task, revision=None):
            params = {"id": task}
            if revision is not None:
                params["version"] = revision
            return harness.core.request("structured.get", params)["structuredAnalyses"][0]

        def finished(task, revision):
            def projected():
                value = current(task)
                if value["version"] >= revision and value["status"] != "loading":
                    return value
                return None
            result = harness.wait_for(projected, timeout=10)
            assert result["status"] == "complete", result
            assert result["version"] == revision
            return result

        task = harness.chat("三间教室临时停用，按原有教师和班级安排补课，通知先只出草稿。",
                            structured_files=uploads)["structured"]
        first = finished(task, 1)
        assert "11 场可安排，1 场待人工协调" in first["summary"]
        assert len(state(first)["noticeDraft"]) == 11
        assert state(first)["assignments"]["C03"] == ["Z03", "R-A"]  # class conflict
        assert state(first)["assignments"]["C04"] == ["Z04", "R-A"]  # teacher conflict
        assert state(first)["assignments"]["C05"] == ["S05", "R-B"]  # room conflict
        assert state(first)["assignments"]["C11"] == ["S11", "R-BACK"]
        assert "C12" not in state(first)["assignments"]  # insufficient seating
        rows = {row["key"]: row for row in first["rows"]}
        assert rows["C01"]["values"]["alternatives"] == "S01 · R-B；S01 · R-C"
        assert rows["C01"]["evidence"][0]["locator"] == "课程 · 第 2 行"
        harness.chat("锁定课程 C01", structured_id=task)
        second = finished(task, 2)

        def act(version, action, **payload):
            return harness.core.request("structured.action", {
                "id": task, "version": version, "action": action, "payload": payload,
            })

        act(second["version"], "lock", courseId="C02")
        locked = finished(task, 3)
        act(3, "propose_closure", roomId="R-BACK", source="值班提醒")
        pending = finished(task, 4)
        assert state(pending)["pendingClosures"] == [{"roomId": "R-BACK", "source": "值班提醒"}]
        assert state(pending)["assignments"] == state(locked)["assignments"]
        with pytest.raises(CoreError, match="工作台已更新"):
            act(3, "adopt_closure", roomId="R-BACK")
        with pytest.raises(CoreError, match="不支持此操作"):
            act(4, "send_notice")
        act(4, "propose_closure", roomId="r-back", source="物业通知")
        assert current(task)["version"] == 4

        harness.core.kill()
        harness.core.start()
        assert state(current(task))["pendingClosures"] == state(pending)["pendingClosures"]
        assert state(current(task))["assignments"] == state(locked)["assignments"]
        act(4, "adopt_closure", roomId="R-BACK")
        revised = finished(task, 5)
        assert not state(revised)["pendingClosures"]
        assert state(revised)["assignments"]["C11"] == ["S11", "R-C11"]
        assert set(state(revised)["assignments"]) == set(state(first)["assignments"])
        assert [key for key in state(revised)["assignments"] if state(revised)["assignments"][key] != state(first)["assignments"][key]] == ["C11"]
        assert [row["key"] for row in revised["rows"] if row["values"]["status"] == "已锁定"] == ["C01", "C02"]
        assert "R-C11" in next(row["text"] for row in state(revised)["noticeDraft"] if row["courseId"] == "C11")
        assert state(current(task, 1))["assignments"] == state(first)["assignments"]
        assert not harness.core.named("reminder")
        act(5, "propose_closure", roomId="R-BACK", source="同一个事件的另一条来源")
        assert current(task)["version"] == 5
        export = revised["export"]
        result = harness.core.request("resource.get", {"id": export["id"], "version": export["version"]})
        downloaded = json.loads(base64.b64decode(result["content_base64"]))
        assert downloaded["version"] == revised["version"]
        assert state(downloaded)["noticeDraft"] == state(revised)["noticeDraft"]
    assert {path.name: path.read_bytes() for path in source_dir.glob("*")} == original
