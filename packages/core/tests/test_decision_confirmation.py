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
        assert click(app, card, "choose_1")["applied"]
        assert "用户选择：重构" in str(provider.requests[-1]["body"])
        assert not app.trust.permits("files")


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
