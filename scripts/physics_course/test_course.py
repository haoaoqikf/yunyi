import json
import math
import re
import runpy
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from yunyi_core.service import Service

from .lessons import Question, course, new_design
from .physics import charging, oscillator
from .runner import Classroom, ReadOnlyConfig, SelectedKey, exclusive_run


def read_trace(directory, name):
    return [json.loads(line) for line in (directory / name).read_text(encoding="utf-8").splitlines()]


def test_samples_units_and_independent_batches():
    design = new_design()
    assert re.fullmatch(r"PHY-[0-9A-F]{6}", design["notebook"])
    plan = {q.label: q.text for q in course(design, "Siena 观察") if isinstance(q, Question)}
    assert len(plan) == 34
    assert plan["final-recap-recheck"] == plan["final-recap"]
    for phase in ("phase1", "phase2", "phase3", "rc"):
        blocks = [plan[f"{phase}-lab{i}"] for i in range(1, 4)]
        assert sum(map(len, blocks)) > 24000 and max(map(len, blocks)) < 12000
        times = [float(row.split(",")[0]) for block in blocks for row in block.splitlines() if row[:1].isdigit()]
        assert times == sorted(set(times))
    assert oscillator(math.pi / 8, 0.5, 0)[2] == pytest.approx(-0.4)
    assert oscillator(math.pi / 4, 2, 0)[2] == pytest.approx(-0.2)
    assert oscillator(1, 0.5, 0.4)[-1] < 0.04
    assert charging(1)[1] == pytest.approx(3.16060279)
    assert abs(charging(1)[-1]) < 1e-8


@pytest.mark.parametrize("exception", [KeyboardInterrupt, RuntimeError])
def test_complete_course_resumes_on_original_message_and_exports_auditable_calls(tmp_path, exception):
    design = {**new_design(), "model": "课堂假模型"}
    steps = list(course(design, "传感器测试替身"))
    retry_question = next(q for q in steps if q.label == "phase2-lab1").text

    def interrupted(prompt):
        if json.loads(prompt.split("\n", 1)[1])["问题"] == retry_question:
            raise exception()
        return "已阅读。"

    database = tmp_path / "classroom"
    with closing(Service(database, lambda *_: None, vault={})) as service:
        with pytest.raises((RuntimeError, KeyboardInterrupt)):
            Classroom(service, tmp_path, design, interrupted).run(steps)
        uid = service.timeline()["messages"][-1]["id"]
        assert read_trace(tmp_path, "outbound.jsonl")[-1]["user_id"] == uid
    with closing(Service(database, lambda *_: None, vault={})) as service:
        runner = Classroom(service, tmp_path, design, lambda _: "已阅读。")
        with pytest.raises(ValueError, match="课程内容发生变化"):
            runner.run([Question("phase2-lab1", "改写过的题目")])
        runner.run(steps)
        answers = read_trace(tmp_path, "calls.jsonl")
        by_label = {turn["label"]: turn for turn in answers}
        assert by_label["final-recap"]["user_id"] < by_label["sensor-clarify"]["user_id"] < by_label["final-recap-recheck"]["user_id"]
        retries = [r for r in read_trace(tmp_path, "outbound.jsonl") if r["user_id"] == uid]
        assert len(retries) == 2 and len([r for r in answers if r["user_id"] == uid]) == 1
        assert len(read_trace(tmp_path, "attempts.jsonl")) == 1
        before = service.timeline()
        # 模拟完成动作后、落下完成标记前退出。
        with service.store.connect() as db:
            db.execute("UPDATE course_step SET done=0 WHERE label IN ('restore','final-recap','final-recap-recheck')")
        runner.run(steps)
        assert service.timeline() == before
        assert len(before["memories"]) == 1 and before["memories"][0]["enabled"]
        assert read_trace(tmp_path, "calls.jsonl") == answers
    audit = runpy.run_path(str(Path(__file__).resolve().parents[1] / "verify-physics-history.py"))
    messages = audit["read_messages"](database / "yunyi.sqlite3")
    turns, missing = audit["verify_trace"](tmp_path, messages)
    assert not missing and not audit["verify_compression"](turns, messages)


def test_readonly_production_config_and_run_lock(tmp_path):
    config_file = tmp_path / "production.sqlite3"
    with closing(sqlite3.connect(config_file)) as db:
        db.execute("CREATE TABLE example(value)")
    with ReadOnlyConfig(config_file).connect() as db:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            db.execute("INSERT INTO example VALUES(1)")
    vault = SelectedKey({"model-a": "替身凭据"}, "model-a")
    assert vault.get("model-a") == "替身凭据"
    with pytest.raises(ValueError):
        vault.get("model-b")
    assert not hasattr(vault, "put")
    with exclusive_run(tmp_path):
        with pytest.raises(sqlite3.OperationalError, match="locked"):
            with exclusive_run(tmp_path):
                pytest.fail("同一目录不应允许两个恢复进程")


def test_cli_creates_new_run_only_and_pins_provider_on_resume(tmp_path, monkeypatch):
    from . import __main__ as cli

    selected = {"id": "local-fixture", "model": "假模型"}
    sent = []

    def answer(prompt):
        sent.append(prompt)
        return "课堂答复"

    monkeypatch.setattr(cli, "siena_question", lambda path: "采样")
    monkeypatch.setattr(cli, "selected_model", lambda path: (selected, answer))
    monkeypatch.setattr(cli, "course", lambda design, sensor: [Question("opening", "开课")])
    directory = tmp_path / "trial"
    args = ["--run-dir", str(directory), "--siena-csv", "unused.csv",
            "--config-db", str(tmp_path / "app" / "yunyi.sqlite3")]
    assert cli.main(args) == 0
    design = (directory / "design.json").read_bytes()
    with pytest.raises(SystemExit):
        cli.main(args)
    assert cli.main([*args, "--resume"]) == 0
    selected["model"] = "另一模型"
    with pytest.raises(SystemExit):
        cli.main([*args, "--resume"])
    assert (directory / "design.json").read_bytes() == design
    assert len(sent) == 1


def test_retry_of_repeated_question_targets_the_later_round(tmp_path):
    same = "再问一次，释放时速度是多少？"
    steps = [Question("first", same), Question("again", same)]
    replies = iter(["零", None])

    def fail_second(_):
        value = next(replies)
        if value is None:
            raise RuntimeError("模拟供应商中断")
        return value

    with closing(Service(tmp_path / "classroom", lambda *_: None, vault={})) as service:
        design = {"model": "课堂假模型"}
        with pytest.raises(RuntimeError):
            Classroom(service, tmp_path, design, fail_second).run(steps)
        Classroom(service, tmp_path, design, lambda _: "释放时瞬时静止。").run(steps)
    assert [(r["label"], r["user_id"]) for r in read_trace(tmp_path, "outbound.jsonl")] == [
        ("first", 1), ("again", 3), ("again", 3),
    ]
    assert [r["assistant_id"] for r in read_trace(tmp_path, "calls.jsonl")] == [2, 4]
