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


def test_removing_key_while_waiting_for_choice_makes_turn_retryable(tmp_path, vault, monkeypatch):
    import pytest
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.errors import UserError
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    steps = [
        {"kind": "tool", "name": "request_confirmation",
         "args": {"question": "采用哪个方案？", "options": ["小改", "重构"]}},
        {"kind": "text", "text": "设置修正后已继续。"},
    ]
    with FakeProvider("openai", steps) as provider:
        app = Service(tmp_path, lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            config = {"name": "回环模型", "api": "openai", "base_url": provider.base_url,
                      "models": [{"id": "fake"}]}
            save = app.handlers["provider.save"]
            id = save(config=config, key="fixture-key", active_model="fake")["id"]
            question = app.handlers["chat.send"](text="先问我选择哪个方案")["id"]
            card = active(app, "decision")
            before = app.handlers["timeline"]()
            assert next(m for m in before["messages"] if m["id"] == question)["status"] == "等待授权"
            assert len(provider.requests) == 1

            save(config=config, id=id, key="")
            with pytest.raises(UserError, match="配置 API 密钥"):
                click(app, card, "choose_0")
            view = app.handlers["timeline"]()
            original = next(m for m in view["messages"] if m["id"] == question)
            assert original["status"] == "失败"
            assert "配置 API 密钥" in original["detail"]["error"]
            assert not next(s for s in view["surfaces"] if s["id"] == card["id"])["actions"]
            assert len(provider.requests) == 1
            board = app.handlers["runs.overview"]()["taskBoard"]
            assert board["active"] == []
            assert next(entry["state"] for entry in board["recent"] if entry["question"] == question) == "failed"

            save(config=config, id=id, key="fixture-key")
            result = app.handlers["chat.retry"](id=question)
            assert result["id"] == question and result["reply_id"]
            answer = next(m for m in app.handlers["timeline"]()["messages"] if m["id"] == result["reply_id"])
            assert answer["reply_to"] == question and answer["body"] == "设置修正后已继续。"
            assert len(provider.requests) == 2
        finally:
            app.close()
