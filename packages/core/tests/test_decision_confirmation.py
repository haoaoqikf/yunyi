from support import harness


def active(app, kind):
    return next(s for s in app.timeline()["surfaces"] if s["kind"] == kind and s["actions"])


def click(app, card, action):
    return app.act(card["id"], action, revision=card["revision"])


def test_choice_resumes_task_without_granting_execution(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "tool", "name": "request_confirmation",
             "args": {"question": "采用哪个方案？", "options": ["小改", "重构"]}},
            {"kind": "text", "text": "收到。"},
        ])
        app.send("先问我选择哪个方案")
        card = active(app, "decision")
        assert card["payload"]["choices"] == ["小改", "重构"]
        # 普通确认就地呈现，不抢注意力。
        assert card["container"] == "inline"
        assert click(app, card, "choose_1")["applied"]
        assert "用户选择：重构" in str(provider.requests[-1]["body"])
        assert not app.trust.permits("files")


def test_background_authorization_cannot_be_requested_as_a_general_decision(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        app.trust.grant(0, {
            item["id"]: item["version"] for item in app.trust.snapshot()["capabilities"]
        })
        provider.steps.extend([
            {"kind": "tool", "name": "request_confirmation",
             "args": {"question": "是否授权定时任务？"}},
            {"kind": "text", "text": "已使用全局授权。"},
        ])
        app.send("每天帮我整理简报")
        assert "通用确认不能处理执行授权" in str(provider.requests[-1]["body"])
        assert not [surface for surface in app.timeline()["surfaces"]
                    if surface["kind"] in {"decision", "execution_trust"}]


def test_trash_requires_exact_decision_even_with_global_grant(tmp_path, vault):
    work = tmp_path / "work"
    work.mkdir()
    a, b = work / "one.txt", work / "two.txt"
    a.write_text("one", encoding="utf-8")
    b.write_text("two", encoding="utf-8")
    with harness(tmp_path, vault) as (app, provider):
        app.configure_workspace(str(work))
        app.send("移入回收站前必须问我")
        provider.steps.extend([
            {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["one.txt"]}},
            {"kind": "tool", "name": "move_to_trash", "args": {"paths": ["two.txt"]}},
            {"kind": "text", "text": "已处理。"},
        ])
        app.send("处理两份旧稿")
        grant, first = active(app, "execution_trust"), active(app, "decision")
        assert first["container"] == "modal"
        assert click(app, grant, "grant_all")["applied"]
        assert a.exists() and b.exists()
        assert click(app, first, "choose_0")["applied"]
        assert not a.exists() and b.exists()
        second = active(app, "decision")
        assert second["payload"]["target"] == ["two.txt"]
        assert not click(app, first, "choose_0")["applied"]
        assert click(app, second, "choose_1")["applied"]
        assert b.exists()
        assert app.trust.permits("files")


def test_simultaneous_choices_cannot_resume_twice(tmp_path, vault):
    from concurrent.futures import ThreadPoolExecutor

    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind": "tool", "name": "request_confirmation", "args": {"question": "执行吗？"}},
            {"kind": "text", "text": "收到。"},
        ])
        app.send("先问我再继续")
        card = active(app, "decision")
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(click, app, card, "choose_0") for _ in range(2)]
            assert sorted(result.result(timeout=10)["applied"] for result in futures) == [False, True]
        assert len(provider.requests) == 2
        assert app.timeline()["messages"][-1]["body"] == "收到。"


def test_emergency_stop_cancels_task_waiting_for_a_decision(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.append(
            {"kind": "tool", "name": "request_confirmation", "args": {"question": "执行吗？"}},
        )
        app.send("先问我再继续")
        card = active(app, "decision")
        assert app.emergency_stop()["queued_cancelled"] == 1
        assert not click(app, card, "choose_0")["applied"]
        assert len(provider.requests) == 1
