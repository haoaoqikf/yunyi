import base64
import json

import pytest

from support import harness
from yunyi_core.conversation import timeline
from yunyi_core.errors import UserError
from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.resources import Resources
from yunyi_core.storage import Store, message, save_setting


def test_resource_round_trip_and_range(tmp_path):
    resources = Resources(Store(tmp_path))
    item = resources.register(b"0123456789", "report.txt", kind="document")

    assert resources.read(item["id"], item["version"]) == b"0123456789"
    assert resources.read(item["id"], item["version"], 3, 4) == b"3456"
    assert resources.metadata(item["id"])["name"] == "report.txt"


def test_resource_rejects_invalid_ids_and_names(tmp_path):
    resources = Resources(Store(tmp_path))
    for name in ("../secret.txt", "a/b.txt", "", ".", "x" * 241):
        try:
            resources.register(b"text", name)
            assert False, f"invalid name accepted: {name}"
        except UserError:
            pass
    try:
        resources.read("../../secret")
        assert False, "invalid identifier should fail"
    except UserError:
        pass
    try:
        resources.read("00000000-0000-4000-8000-000000000000", 0)
        assert False, "invalid version should fail"
    except UserError:
        pass


def test_resource_reference_is_saved_with_message(tmp_path):
    store = Store(tmp_path)
    resources = Resources(store)
    item = resources.register(b"image", "photo.png", kind="image")
    with store.connect() as db:
        message_id = message(db, "用户", "看看这张图")
    resources.attach(message_id, item["id"])

    assert resources.for_message(message_id)[0]["id"] == item["id"]
    with store.connect() as db:
        data = timeline(db)
    assert data["messages"][-1]["resources"] == [
        {"id": item["id"], "version": 1, "kind": "image", "name": "photo.png"}
    ]


def test_same_source_gets_new_version_and_keeps_old_content(tmp_path):
    resources = Resources(Store(tmp_path))
    first = resources.register(
        b"<html>one</html>", "calculator.html", source_key="file:c:\\work\\calculator.html"
    )
    second = resources.register(
        b"<html>two</html>", "calculator.html", source_key="file:c:\\work\\calculator.html"
    )

    assert first["version"] == 1 and second["version"] == 2
    assert first["id"] == second["id"]
    assert resources.read(first["id"], 1) == b"<html>one</html>"
    assert resources.read(first["id"], 2) == b"<html>two</html>"
    # 内容未变时复用同一版本，不再写入新文件。
    third = resources.register(
        b"<html>two</html>", "calculator.html", source_key="file:c:\\work\\calculator.html"
    )
    assert third["version"] == 2


def test_relabeling_saved_file_keeps_original_history_label(tmp_path):
    resources = Resources(Store(tmp_path / "data"))
    file = tmp_path / "图.pdf"
    file.write_bytes(b"%PDF example")
    first = resources.register_path(file, workdir=tmp_path, name="原参考")
    renamed = resources.register_path(file, workdir=tmp_path, name="对照报告")
    same = resources.register_path(file, workdir=tmp_path, name="对照报告")
    assert first["id"] == renamed["id"]
    assert (first["version"], renamed["version"], same["version"]) == (1, 2, 2)
    assert resources.metadata(first["id"], 1)["name"] == "原参考"
    assert resources.metadata(first["id"], 2)["name"] == "对照报告"
    assert renamed["kind"] == "pdf"
    assert resources.read(first["id"], 2) == file.read_bytes()


def test_file_card_preserves_unknown_and_exact_byte_size():
    from yunyi_core.surfaces import payload_of

    file = {"name": "交付.txt", "path": "交付.txt"}
    assert "size" not in payload_of("file", file)
    assert payload_of("file", {**file, "size": 0})["size"] == 0
    assert payload_of("file", {**file, "size": 1536})["size"] == 1536


def test_resource_survives_restart(tmp_path):
    first = Resources(Store(tmp_path)).register(b"persisted", "note.md", source="user")
    reopened = Resources(Store(tmp_path))
    assert reopened.read(first["id"], first["version"]) == b"persisted"
    assert reopened.metadata(first["id"])["source"] == "user"


def test_links_must_reference_resources_of_the_same_turn(tmp_path):
    store = Store(tmp_path)
    resources = Resources(store)
    item = resources.register(b"image", "photo.png", kind="image")
    with store.connect() as db:
        question = message(db, "用户", "看图")
        reply = message(db, "云仪", "", reply_to=question)
    resources.attach(question, item["id"])

    body = (
        f"结果 ![图](resource:{item['id']}/1) 和 "
        "[伪造](resource:11111111-1111-4111-8111-111111111111/1)"
    )
    cleaned = resources.link_body(body, question, reply)
    assert f"resource:{item['id']}/1" in cleaned
    assert "伪造" in cleaned and "11111111" not in cleaned
    assert resources.for_message(reply)[0]["id"] == item["id"]


def test_run_resources_move_to_reply_and_history_reads_them(tmp_path):
    store = Store(tmp_path)
    resources = Resources(store)
    with store.connect() as db:
        question = message(db, "用户", "生成计算器")
        run = db.execute(
            "INSERT INTO agent_run(question,state) VALUES (?, '完成')", (question,)
        ).lastrowid
    item = resources.register(b"<html></html>", "calculator.html", kind="web", source="assistant")
    resources.attach_run(run, item["id"])
    assert resources.for_question_run(question)[0]["id"] == item["id"]

    with store.connect() as db:
        reply = message(db, "云仪", "已生成", reply_to=question)
    resources.attach_run_refs(run, reply)
    assert resources.for_message(reply)[0]["id"] == item["id"]
    with store.connect() as db:
        data = timeline(db)
    assert [m["resources"] for m in data["messages"] if m["id"] == reply][0][0]["kind"] == "web"


def test_resource_must_be_linked_before_range_read(tmp_path):
    resources = Resources(Store(tmp_path))
    item = resources.register(b"secret", "note.txt")
    assert not resources.allowed(item["id"], item["version"])


def test_share_resource_tool_attaches_to_reply(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        workspace = tmp_path / "work"
        workspace.mkdir()
        (workspace / "chart.png").write_bytes(b"png-bytes")
        app.config.set("local_workspace", str(workspace))
        with app.store.connect() as db:
            save_setting(db, "execution_trust", {"revision": 1, "granted": {"files": CAPABILITIES["files"][0]}})
        provider.steps.extend([
            {"kind": "tool", "name": "share_resource", "args": {"path": "chart.png"}},
            {"kind": "text", "text": "已生成图表。"},
        ])
        app.handlers["chat.send"](text="生成一张图表")
        data = app.handlers["timeline"]()
        reply = data["messages"][-1]
        assert reply["body"] == "已生成图表。"
        assert reply["resources"] == [
            {"id": reply["resources"][0]["id"], "version": 1, "kind": "image", "name": "chart.png"}
        ]


def test_concurrent_updates_keep_contiguous_versions(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    resources = Resources(Store(tmp_path))
    with ThreadPoolExecutor(max_workers=4) as pool:
        items = list(pool.map(
            lambda index: resources.register(
                f"content-{index}".encode(), "calc.html", source_key="file:c:\\calc.html"
            ),
            range(6),
        ))
    assert sorted(item["version"] for item in items) == [1, 2, 3, 4, 5, 6]
    assert len({item["id"] for item in items}) == 1
    for version in range(1, 7):
        assert resources.read(items[0]["id"], version)


def test_resource_get_returns_ranges_only_for_linked_content(tmp_path, vault):
    with harness(tmp_path, vault) as (app, _provider):
        with app.store.connect() as db:
            question = message(db, "用户", "看附件")
        linked = app.resources.register_for_message(question, b"abcdef", "a.txt")
        result = app.handlers["resource.get"](
            id=linked["id"], version=1, start=1, length=3
        )
        assert base64.b64decode(result["content_base64"]) == b"bcd"
        assert result["resource"]["size"] == 6

        loose = app.resources.register(b"secret", "b.txt")
        with pytest.raises(UserError, match="尚未关联"):
            app.handlers["resource.get"](id=loose["id"], version=1, start=0, length=3)


def test_resource_get_rejects_incomplete_registered_file(tmp_path, vault):
    with harness(tmp_path, vault) as (app, _provider):
        with app.store.connect() as db:
            question = message(db, "用户", "看附件")
        linked = app.resources.register_for_message(question, b"abcdef", "a.txt")
        asset = app.resources.root / app.resources.metadata(linked["id"])["path"]
        get = app.handlers["resource.get"]

        for damaged in (b"", b"abc", b"abcdefg"):
            asset.write_bytes(damaged)
            with pytest.raises(UserError, match="资源文件不完整"):
                get(id=linked["id"], start=0, length=10)

        asset.write_bytes(b"abcdef")
        for start, length, expected in ((0, 3, b"abc"), (3, 10, b"def"), (6, 10, b"")):
            result = get(id=linked["id"], start=start, length=length)
            assert base64.b64decode(result["content_base64"]) == expected


def test_timeline_only_carries_resource_metadata(tmp_path):
    store = Store(tmp_path)
    resources = Resources(store)
    with store.connect() as db:
        question = message(db, "用户", "看看大图")
    ref = resources.register_for_message(question, b"x" * (1024 * 1024), "large.png", source="user")
    with store.connect() as db:
        data = timeline(db)
    serialized = json.dumps(data, ensure_ascii=False)
    assert len(serialized) < 5000
    assert data["messages"][-1]["resources"] == [
        {"id": ref["id"], "version": 1, "kind": "image", "name": "large.png"}
    ]


def test_external_links_open_in_system_browser(tmp_path, vault, monkeypatch):
    opened = []
    monkeypatch.setattr("webbrowser.open", lambda url, new=0: opened.append(url) or True)
    with harness(tmp_path, vault) as (app, _provider):
        assert app.handlers["browser.open"](url="https://example.org/read")["opened"]
        assert opened == ["https://example.org/read"]
        with pytest.raises(UserError, match="http"):
            app.handlers["browser.open"](url="file:///C:/secret.txt")


def test_generated_web_page_bundles_local_assets(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "style.css").write_text("body { background: url('dot.png'); color: red; }", encoding="utf-8")
    (site / "app.js").write_text("document.title = '计算器';", encoding="utf-8")
    (site / "dot.png").write_bytes(b"png")
    (tmp_path / "secret.css").write_text(".secret { color: black; }", encoding="utf-8")
    (site / "index.html").write_text(
        "<!doctype html><html><head><link rel=\"stylesheet\" href=\"style.css\">"
        "<link rel=\"stylesheet\" href=\"../secret.css\"></head>"
        "<body><h1>复利计算器</h1><img src=\"dot.png\">"
        "<script src=\"app.js\"></script></body></html>",
        encoding="utf-8",
    )

    resources = Resources(Store(tmp_path / "data"))
    ref = resources.register_path("site", workdir=tmp_path)
    html = resources.read(ref["id"], ref["version"]).decode("utf-8")

    assert ref["kind"] == "web"
    assert "color: red" in html and "data:image/png;base64" in html
    assert "document.title = '计算器'" in html
    assert 'href="style.css"' not in html and 'src="app.js"' not in html
    # 目录外素材不进入网页内容。
    assert "secret" not in html


def test_unsupported_model_explains_and_keeps_image_for_retry(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        settings = app.providers.settings()
        current = settings["providers"][0]
        app.providers.save(
            {
                "name": current["name"],
                "api": current["api"],
                "base_url": current["base_url"],
                "models": [{"id": "fake", "image_input": "unsupported"}],
            },
            id=current["id"],
        )
        image = base64.b64encode(b"not-a-real-png").decode("ascii")
        requests_before = len(provider.requests)
        app.handlers["chat.send"](
            text="看图",
            attachments=[{"name": "shot.png", "media_type": "image/png", "content_base64": image}],
        )
        data = app.handlers["timeline"]()
        question = data["messages"][-1]
        assert question["status"] == "失败"
        assert "不支持图片输入" in question["detail"]["error"]
        assert question["resources"][0]["kind"] == "image"
        # 能力明确不支持时不发出模型请求，切换模型后重试仍带着原图。
        assert len(provider.requests) == requests_before


def test_anthropic_model_receives_base64_image(tmp_path, vault):
    with harness(tmp_path, vault, api="anthropic") as (app, provider):
        settings = app.providers.settings()
        current = settings["providers"][0]
        app.providers.save(
            {
                "name": current["name"],
                "api": current["api"],
                "base_url": current["base_url"],
                "models": [{"id": "fake", "image_input": "supported"}],
            },
            id=current["id"],
        )
        provider.steps.append({"kind": "text", "text": "看到了。"})
        image = base64.b64encode(b"png-bytes").decode("ascii")
        app.handlers["chat.send"](
            text="看图",
            attachments=[{"name": "shot.png", "media_type": "image/png", "content_base64": image}],
        )
        body = json.dumps(provider.requests[-1]["body"], ensure_ascii=False)
        assert '"type": "image"' in body or '"type":"image"' in body
        assert image in body


def test_unknown_image_capability_reports_model_hint(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.fail_status = 415
        image = base64.b64encode(b"not-a-real-png").decode("ascii")
        app.handlers["chat.send"](
            text="看图",
            attachments=[{"name": "shot.png", "media_type": "image/png", "content_base64": image}],
        )
        data = app.handlers["timeline"]()
        assert data["messages"][-1]["status"] == "失败"
        assert "可能不支持图片输入" in data["messages"][-1]["detail"]["error"]


def test_supported_model_receives_image_attachment(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        settings = app.providers.settings()
        current = settings["providers"][0]
        app.providers.save(
            {
                "name": current["name"],
                "api": current["api"],
                "base_url": current["base_url"],
                "models": [{"id": "fake", "image_input": "supported"}],
            },
            id=current["id"],
        )
        provider.steps.append({"kind": "text", "text": "看到了图片。"})
        image = base64.b64encode(b"not-a-real-png").decode("ascii")
        app.handlers["chat.send"](
            text="看图",
            attachments=[{"name": "shot.png", "media_type": "image/png", "content_base64": image}],
        )
        data = app.handlers["timeline"]()
        assert data["messages"][-1]["body"] == "看到了图片。"
        question = next(m for m in data["messages"] if m["role"] == "用户")
        assert question["resources"][0]["kind"] == "image"
        assert "image_url" in json.dumps(provider.requests[-1]["body"], ensure_ascii=False)


def test_web_delivery_respects_explicit_conversation_presentation(tmp_path, vault):
    """通过真实对话、工具与时间线验证：明确展示方式优先于供应商建议。"""
    with harness(tmp_path, vault) as (app, provider):
        for question, model_inline, expect_inline in (
            ("做一个复利演示，只给我链接，不要内嵌。", True, False),
            ("做一个复利演示，这次直接嵌进来。", False, True),
        ):
            provider.steps.extend([
                {"kind": "tool", "name": "create_web_artifact", "args": {
                    "name": "capital.html", "html": "<!doctype html><h1>复利演示</h1>",
                    "inline_visual": model_inline,
                }},
                {"kind": "text", "text": "已生成复利演示。"},
            ])
            sent = app.handlers["chat.send"](text=question)["id"]
            reply = next(m for m in app.handlers["timeline"]()["messages"] if m.get("reply_to") == sent)
            artifact, = reply["resources"]
            assert artifact["kind"] == "web"
            assert bool(artifact.get("inline_visual")) is expect_inline
            assert app.resources.read(artifact["id"], artifact["version"]).startswith(b"<!doctype html>")


def test_retry_cannot_send_only_some_attachments_after_registration_failed(tmp_path, vault, monkeypatch):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.service import Service

    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW1sAAAAASUVORK5CYII="
    attachments = [{"name": name, "media_type": "image/png", "content_base64": png}
                   for name in ("first.png", "second.png")]
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    with FakeProvider("openai", [{"kind": "text", "text": "已比较。"}]) as provider:
        app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            app.handlers["provider.save"](
                config={"name": "回环", "api": "openai", "base_url": provider.base_url,
                        "models": [{"id": "fake", "image_input": "supported"}]},
                key="fixture-key", active_model="fake",
            )
            register = app.resources.register_for_message

            def fail_second(mid, data, name, **kwargs):
                if name == "second.png":
                    raise OSError("fixture disk unavailable")
                return register(mid, data, name, **kwargs)

            send = app.handlers["chat.send"]
            with monkeypatch.context() as patch:
                patch.setattr(app.resources, "register_for_message", fail_second)
                with pytest.raises((OSError, UserError)):
                    send(text="比较这两张图", attachments=attachments)

            failed = app.handlers["timeline"]()["messages"][0]
            assert failed["status"] == "失败"
            assert len(failed["resources"]) == 1
            assert not provider.requests
            with pytest.raises(UserError, match="重新"):
                app.handlers["chat.retry"](id=failed["id"])
            assert not provider.requests
            assert "重新" in failed["detail"]["error"]

            send(text="比较这两张图", attachments=attachments)
            assert len(provider.requests) == 1
            mixed = [item for row in provider.requests[0]["body"]["messages"]
                     if isinstance(row["content"], list) for item in row["content"]]
            assert sum(item["type"] == "image_url" for item in mixed) == 2
        finally:
            app.close()


@pytest.mark.parametrize("kind", ["document", "table", "chunked"])
def test_same_length_resource_changes_cannot_replace_the_original(tmp_path, vault, monkeypatch, kind):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    table = kind == "table"
    original = b"month,amount\n2022-12,100\n" if table else b"0123456789abcdef"
    if kind == "chunked":
        original *= 327_681
    changed = original.replace(b"100", b"900") if table else b"X" + original[1:]
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        ref = app.resources.register(original, "cost.csv" if table else "report.txt")
        with app.store.connect() as db:
            mid = message(db, "云仪", "来自已登记的材料")
        app.resources.attach(mid, ref["id"])
        metadata = app.resources.metadata(ref["id"], ref["version"])
        source = app.resources.root / metadata["path"]
        args = {"id": ref["id"], "version": ref["version"]}
        read = app.handlers["resource.get"]
        assert base64.b64decode(read(**args, start=0, length=5)["content_base64"]) == original[:5]
        assert base64.b64decode(read(**args, start=5, length=4)["content_base64"]) == original[5:9]
        if table:
            assert app.handlers["resource.preview_table"](**args)["rows"] == [["2022-12", "100"]]
        source.write_bytes(changed)
        assert source.stat().st_size == len(original)
        with pytest.raises(UserError, match="不完整或已变化"):
            read(**args, start=5, length=4)
        if table:
            with pytest.raises(UserError, match="不完整或已变化"):
                app.handlers["resource.preview_table"](**args)
        source.write_bytes(original)
        assert base64.b64decode(read(**args, start=5, length=4)["content_base64"]) == original[5:9]
        if table:
            assert app.handlers["resource.preview_table"](**args)["rows"] == [["2022-12", "100"]]
        assert not provider.requests


def test_retry_requires_every_registered_image_until_original_is_restored(
    tmp_path, vault, monkeypatch,
):
    from fixtures.fake_provider import FakeProvider
    from yunyi_core.service import Service

    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW1sAAAAASUVORK5CYII="
    attachments = [{"name": name, "media_type": "image/png", "content_base64": png}
                   for name in ("first.png", "second.png")]
    monkeypatch.setattr(Service, "_cognition_pass", lambda self: None)
    with FakeProvider("openai", [{"kind": "text", "text": "两张图已比较。"}]) as provider:
        app = Service(tmp_path / "data", lambda *_: None, vault, defer_polling=True)
        app.discovery.changed = lambda: None
        try:
            def configure(capability, id=None):
                return app.handlers["provider.save"](
                    config={"name": "回环", "api": "openai", "base_url": provider.base_url,
                            "models": [{"id": "fake", "image_input": capability}]},
                    key="fixture-key" if id is None else None, id=id, active_model="fake",
                )["id"]

            id = configure("unsupported")
            first = app.handlers["chat.send"](text="比较这两张图", attachments=attachments)
            question = first["id"]
            rejected = app.handlers["timeline"]()["messages"][0]
            assert rejected["status"] == "失败"
            assert len(rejected["resources"]) == 2 and not provider.requests
            broken = rejected["resources"][1]
            metadata = app.resources.metadata(broken["id"], broken["version"])
            asset = app.resources.root / metadata["path"]
            asset.write_bytes(b"damaged fixture image")

            configure("supported", id)
            retry = app.handlers["chat.retry"]
            result = retry(id=question)
            assert "reply_id" not in result
            damaged = app.handlers["timeline"]()["messages"][0]
            assert damaged["status"] == "失败" and "恢复原件后重试" in damaged["detail"]["error"]
            assert str(asset) not in damaged["detail"]["error"]
            assert damaged["resources"] == rejected["resources"]
            assert not provider.requests

            asset.write_bytes(base64.b64decode(png))
            restored = retry(id=question)
            assert restored["id"] == question and restored["reply_id"]
            assert len(provider.requests) == 1
            mixed = [item for row in provider.requests[0]["body"]["messages"]
                     if isinstance(row["content"], list) for item in row["content"]]
            assert sum(item["type"] == "image_url" for item in mixed) == 2
        finally:
            app.close()


@pytest.mark.parametrize("damage", ["missing", "same-size"])
def test_sharing_same_verified_original_restores_existing_resource(tmp_path, vault, monkeypatch, damage):
    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    work = tmp_path / "workspace"
    work.mkdir()
    original = b"year,gdp\n2025,14\n"
    (work / "facts.csv").write_bytes(original)
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})

        def share(text):
            provider.steps.extend([
                {"kind": "tool", "name": "share_resource", "args": {"path": "facts.csv"}},
                {"kind": "text", "text": "原表已附上。"},
            ])
            sent = app.handlers["chat.send"](text=text)
            reply = next(m for m in app.handlers["timeline"]()["messages"] if m["reply_to"] == sent["id"])
            reference, = reply["resources"]
            return reference

        first = share("把这份原表附在回复里。")
        args = {"id": first["id"], "version": first["version"]}
        saved = app.resources.metadata(first["id"], first["version"])
        target = app.resources.root / saved["path"]
        intact = target.stat().st_mtime_ns
        assert share("再附一次相同的原表。") == first
        assert target.stat().st_mtime_ns == intact

        if damage == "missing":
            target.unlink()
        else:
            target.write_bytes(original.replace(b"14", b"99"))
        with pytest.raises(UserError):
            app.handlers["resource.get"](**args)

        assert share("重新附上同一份原表。") == first
        checked = app.handlers["resource.get"](**args)
        assert base64.b64decode(checked["content_base64"]) == original
        assert target.read_bytes() == original
        assert app.resources.metadata(first["id"], first["version"])["digest"] == saved["digest"]
        with app.store.connect() as db:
            assert db.execute("SELECT count(*) FROM resource_version WHERE id=?", (first["id"],)).fetchone()[0] == 1


@pytest.mark.parametrize("alias", ["季度报告", "季度报告.txt"])
def test_sharing_pdf_with_display_name_keeps_pdf_preview(tmp_path, vault, monkeypatch, alias):
    from io import BytesIO

    from pypdf import PdfWriter

    from yunyi_core.service import Service

    monkeypatch.setattr(Service, "start_polling", lambda _: None)
    work = tmp_path / "workspace"
    work.mkdir()
    writer = PdfWriter()
    writer.add_blank_page(width=96, height=96)
    buffer = BytesIO()
    writer.write(buffer)
    original = buffer.getvalue()
    (work / "report.pdf").write_bytes(original)
    with harness(tmp_path, vault) as (app, provider):
        app.discovery.changed = lambda: None
        app.handlers["workspace.configure"](path=str(work))
        app.trust.grant(0, {key: spec[0] for key, spec in CAPABILITIES.items()})
        provider.steps.extend([
            {"kind": "tool", "name": "share_resource", "args": {"path": "report.pdf", "name": alias}},
            {"kind": "text", "text": "已附报告。"},
        ])
        sent = app.handlers["chat.send"](text="把现有 PDF 用指定名称附上。")
        reply = next(m for m in app.handlers["timeline"]()["messages"] if m["reply_to"] == sent["id"])
        ref, = reply["resources"]
        assert ref["name"] == alias
        assert ref["kind"] == "pdf"
        fetched = app.handlers["resource.get"](id=ref["id"], version=ref["version"])
        assert fetched["resource"]["media_type"] == "application/pdf"
        assert base64.b64decode(fetched["content_base64"]) == original
        opened = app.handlers["workspace.open_content"](
            text="打开这个 PDF", kind="document", target={"kind": "resource", "id": ref["id"], "version": ref["version"]},
        )
        assert opened["target"] == {"kind": "resource", "resource": ref}


def test_panel_media_references_only_images_of_same_turn(tmp_path):
    from yunyi_core.media_nodes import referenced_images, merge_refs
    store = Store(tmp_path)
    resources = Resources(store)
    with store.connect() as db:
        question = message(db, "用户", "编排附件")
        other = message(db, "用户", "之前的文件")
    authorized = resources.register(b"image", "a.png", kind="image")
    secret = resources.register(b"unrelated", "b.png", kind="image")
    document = resources.register(b"txt", "a.txt", kind="document")
    resources.attach(question, authorized["id"])
    resources.attach(other, secret["id"])
    resources.attach(question, document["id"])
    parts = [{"layout":{"type":"row","children":[
        {"type":"image","resource":f"resource:{ref['id']}/{ref['version']}","alt":"样例"}
        for ref in (authorized, secret, document)
    ]}}]
    usable = referenced_images(parts, resources.for_turn(question))
    assert [i["id"] for i in usable] == [authorized["id"]]
    assert len(merge_refs(usable, usable)) == 1


def test_panel_artifact_is_registered_without_automatic_inline_flag(tmp_path, vault):
    with harness(tmp_path, vault) as (app, provider):
        provider.steps.extend([
            {"kind":"tool","name":"create_web_artifact","args":{
                "name":"invalid.html","html":"<!doctype html><yy-button>不具备原生语义</yy-button>",
                "inline_visual":True,"for_panel":True,
            }},
            {"kind":"tool","name":"create_web_artifact","args":{
                "name":"demo.html","html":"<!doctype html><canvas></canvas><button class=\"yy-primary\">开始</button>",
                "inline_visual":True,"for_panel":True,
            }},
            {"kind":"text","text":"已登记演示。"},
        ])
        mid=app.handlers["chat.send"](text="做一个交互演示直接嵌进来。")["id"]
        reply=next(m for m in app.handlers["timeline"]()["messages"] if m.get("reply_to")==mid)
        ref,=reply["resources"]
        assert ref["kind"]=="web" and ref["name"]=="demo.html" and not ref.get("inline_visual")
