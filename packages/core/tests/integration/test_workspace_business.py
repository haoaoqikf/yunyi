"""业务入口验收：真实核心、权限、路径选择与交付，只隔离模型和机器外设。"""

import json

from support import harness
from yunyi_core import file_delivery
from yunyi_core.agent import tools
from yunyi_core.execution_trust import CAPABILITIES
from yunyi_core.storage import save_setting


def grant(app):
    with app.store.connect() as db:
        save_setting(db, "execution_trust", {
            "revision": 1, "granted": {cap: spec[0] for cap, spec in CAPABILITIES.items()},
        })


def reply(app, question):
    return next(msg for msg in app.handlers["timeline"]()["messages"] if msg["reply_to"] == question)


def test_system_audio_uses_existing_authority_without_work_directory(tmp_path, vault, monkeypatch):
    calls = []

    def audio(action, volume):
        calls.append((action, volume))
        return {"默认播放设备": {"音量": 15, "已静音": False}}

    def choose(body):
        assert "start_command" not in [tool["function"]["name"] for tool in body["tools"]]
        return {"kind": "tool", "name": "control_output_audio", "args": {"action": "unmute"}}

    monkeypatch.setattr(tools, "output_audio", audio)
    with harness(tmp_path, vault, steps=[choose, {"kind": "text", "text": "默认播放设备已取消静音。"}]) as (app, _):
        grant(app)
        question = app.handlers["chat.send"](text="帮我把我电脑上的声音打开。")["id"]
        assert reply(app, question)["body"] == "默认播放设备已取消静音。"
        assert calls == [("unmute", None)]
        assert not any(s["kind"] in ("config", "execution_trust") for s in app.handlers["timeline"]()["surfaces"])


def test_new_artifact_and_system_query_cannot_trigger_default_workspace_form(tmp_path, vault):
    steps = [
        {"kind": "tool", "name": "request_workspace_for_task", "args": {}},
        {"kind": "tool", "name": "request_config", "args": {"item": "local_workspace"}},
        {"kind": "text", "text": "不需要配置工作目录。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        grant(app)
        question = app.handlers["chat.send"](text="给我做个网页，然后看一下本机的硬件。")["id"]
        assert reply(app, question)["body"] == "不需要配置工作目录。"
        assert not any(s["kind"] == "config" for s in app.handlers["timeline"]()["surfaces"])
        assert not app.config.get("local_workspace")["configured"]


def test_correct_download_destination_without_another_fetch_or_removing_original(tmp_path, vault, monkeypatch):
    content = b"%PDF-1.7 test"
    downloads = tmp_path / "downloads"
    desktop = tmp_path / "desktop"
    desktop.mkdir()
    calls = []

    def download(url, *, name=None):
        calls.append(url)
        return file_delivery.DownloadedFile("example.pdf", content, "application/pdf")

    monkeypatch.setattr(tools, "fetch_download", download)
    monkeypatch.setattr(file_delivery, "default_download_directory", lambda: downloads)
    monkeypatch.setattr(tools, "user_desktop", lambda: desktop)
    steps = [
        {"kind": "tool", "name": "download_file", "args": {"url": "https://example.org/example.pdf"}},
        {"kind": "text", "text": "已保存。"},
        {"kind": "tool", "name": "redeliver_last", "args": {"folder": "桌面"}},
        {"kind": "text", "text": "这次已放桌面。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        grant(app)
        old = app.handlers["chat.send"](text="下载这份 PDF https://example.org/example.pdf")["id"]
        new = app.handlers["chat.send"](text="不要下载目录，这次放到桌面。")["id"]
        assert reply(app, old)["resources"] == reply(app, new)["resources"]
        assert calls == ["https://example.org/example.pdf"]
        assert (desktop / "example.pdf").read_bytes() == (downloads / "example.pdf").read_bytes() == content
        assert not app.config.get("download_directory")["configured"]
        assert not any(s["kind"] in ("config", "execution_trust") for s in app.handlers["timeline"]()["surfaces"])


def test_duplicate_project_waits_for_conversational_selection_then_writes_only_there(tmp_path, vault):
    dev, backup = (tmp_path / version / "yunyi" for version in ("dev", "backup"))
    for root in (dev, backup):
        root.mkdir(parents=True)
        (root / "README.md").write_text(root.parent.name, encoding="utf8")

    def check_prior(body):
        text = json.dumps(body, ensure_ascii=False)
        assert "更新 yunyi 项目的 README.md" in text and "第二个" in text
        return {"kind": "tool", "name": "write_file", "args": {"path": "README.md", "content": "更新完成"}}

    read = {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}
    done = {"kind": "text", "text": "完成。"}
    try_write = {"kind": "tool", "name": "write_file", "args": {"path": "README.md", "content": "不应写入"}}
    with harness(tmp_path / "app", vault, steps=[read, done, read, done, try_write, done, check_prior, done]) as (app, provider):
        grant(app)
        for root in (dev, backup):
            app.handlers["chat.send"](text=f"检查项目 `{root}` 的 README.md")
        candidate = app.handlers["chat.send"](text="更新 yunyi 项目的 README.md")["id"]
        choice = reply(app, candidate)["body"]
        assert "多个可能的项目" in choice and str(dev) in choice and str(backup) in choice
        assert len(provider.requests) == 6
        assert all((root / "README.md").read_text(encoding="utf8") == root.parent.name for root in (dev, backup))
        changed = app.handlers["chat.send"](text="用第二个")["id"]
        assert reply(app, changed)["body"] == "完成。"
        assert (dev / "README.md").read_text(encoding="utf8") == "更新完成"
        assert (backup / "README.md").read_text(encoding="utf8") == "backup"
        assert not app.config.get("local_workspace")["configured"]
        assert not any(s["kind"] == "config" for s in app.handlers["timeline"]()["surfaces"])


def test_correcting_project_after_write_reports_existing_changes_without_replaying(tmp_path, vault):
    original, alternate = (tmp_path / name for name in ("yunyi", "yunyi-copy"))
    original.mkdir()
    alternate.mkdir()
    steps = [
        {"kind": "tool", "name": "write_file", "args": {"path": "README.md", "content": "只写一次"}},
        {"kind": "text", "text": "已写入。"},
    ]
    with harness(tmp_path / "app", vault, steps=steps) as (app, provider):
        grant(app)
        app.handlers["chat.send"](text=f"在项目 `{original}` 里更新 README.md")
        corrected = app.handlers["chat.send"](text=f"不是这个项目，是另一个仓库 `{alternate}`")["id"]
        assert "还没有重跑" in reply(app, corrected)["body"]
        assert "README.md" in reply(app, corrected)["body"]
        assert len(provider.requests) == 2
        assert (original / "README.md").read_text(encoding="utf8") == "只写一次"
        assert not (alternate / "README.md").exists()


def test_explicitly_read_only_project_analysis_reads_selected_repo_without_write_or_shell(tmp_path, vault):
    root = tmp_path / "云仪 项目"
    root.mkdir()
    (root / "README.md").write_text("项目标识：明确选择的云仪", encoding="utf-8")
    default = tmp_path / "另一默认项目"
    default.mkdir()
    (default / "README.md").write_text("无关默认项目", encoding="utf-8")

    def read(body):
        names = {tool["function"]["name"] for tool in body["tools"]}
        assert "read_file" in names
        assert not names & {"start_command", "run_command", "shell", "write_file", "edit_file", "create_directory"}
        assert "本轮严格只读" in json.dumps(body, ensure_ascii=False)
        return {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}

    def answer(body):
        assert "明确选择的云仪" in json.dumps(body, ensure_ascii=False)
        assert "无关默认项目" not in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": "这是云仪项目。"}

    with harness(tmp_path / "app", vault, steps=[read, answer]) as (app, _):
        grant(app)
        app.config.set("local_workspace", str(default))
        question = app.handlers["chat.send"](text=f'"{root}" 只读分析一下，这是一个什么项目？')["id"]
        assert reply(app, question)["body"] == "这是云仪项目。"
        assert app.config.get("local_workspace")["value"] == str(default)
        assert not any(s["kind"] in ("config", "execution_trust") for s in app.handlers["timeline"]()["surfaces"])


def test_missing_ambiguous_or_aliased_explicit_path_does_not_read_default(tmp_path, vault):
    default, one, two = [tmp_path / name for name in ("default", "one", "two")]
    for root in (default, one, two):
        root.mkdir()
    alias = tmp_path / "alias"
    try:
        alias.symlink_to(one, target_is_directory=True)
    except OSError:
        alias = None  # Windows without link creation still covers missing and ambiguous paths.
    read = {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}
    done = {"kind": "text", "text": "没有读取文件。"}
    with harness(tmp_path / "app", vault, steps=[read, done] * 3) as (app, provider):
        grant(app)
        app.config.set("local_workspace", str(default))
        prompts = [
            f'"{tmp_path / "不存在"}" 分析一下，这是一个什么项目？',
            f'"{one}" 或者 "{two}"，请分析一下。',
        ]
        if alias:
            prompts.append(f'"{alias}" 分析一下，这是一个什么项目？')
        for prompt in prompts:
            question = app.handlers["chat.send"](text=prompt)["id"]
            assert "不会改用默认目录" in reply(app, question)["body"]
        assert len(provider.requests) == len(prompts) * 2
        with app.store.connect() as db:
            assert not db.execute("SELECT 1 FROM agent_run WHERE workdir <> ''").fetchone()
        assert not any(s["kind"] == "config" for s in app.handlers["timeline"]()["surfaces"])


def test_explicit_file_analysis_does_not_widen_to_siblings(tmp_path, vault):
    root = tmp_path / "project"
    root.mkdir()
    selected = root / "README.md"
    selected.write_text("指定文件中的内容", encoding="utf-8")
    (root / "other.md").write_text("未指定文件中的内容", encoding="utf-8")

    def read(body):
        assert "本轮严格只读" in json.dumps(body, ensure_ascii=False)
        return {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}

    def answer(body):
        assert "指定文件中的内容" in json.dumps(body, ensure_ascii=False)
        assert "未指定文件中的内容" not in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": "读到了指定文件。"}

    with harness(tmp_path / "app", vault, steps=[read, answer]) as (app, _):
        grant(app)
        question = app.handlers["chat.send"](text=f'"{selected}" 只读取这份文档')["id"]
        assert reply(app, question)["body"] == "读到了指定文件。"
        assert not app.config.get("local_workspace")["configured"]


def test_first_file_authority_resumes_same_explicit_read_scope(tmp_path, vault):
    root = tmp_path / "project"
    root.mkdir()
    (root / "README.md").write_text("确认授权后读取同一项目", encoding="utf-8")

    def answer(body):
        names = {tool["function"]["name"] for tool in body["tools"]}
        assert "read_file" in names and "write_file" not in names and "start_command" not in names
        assert "确认授权后读取同一项目" in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": "已读取项目资料。"}

    steps = [{"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}, answer]
    with harness(tmp_path / "app", vault, steps=steps) as (app, _):
        question = app.handlers["chat.send"](text=f'"{root}" 只读查看这是什么项目')["id"]
        surface = next(s for s in app.handlers["timeline"]()["surfaces"] if s["kind"] == "execution_trust")
        result = app.handlers["surface.act"](id=surface["id"], action="grant_all", revision=surface["revision"])
        assert result["applied"]
        assert reply(app, question)["body"] == "已读取项目资料。"
        assert not app.config.get("local_workspace")["configured"]


RECOMMENDATION_URL = (
    "https://blog.github.com/ai-and-ml/github-copilot/"
    "more-agents-fewer-blind-spots-inside-github-copilot-code-review/"
)


def test_recommendation_url_reaches_web_tool_without_resolving_workspace(tmp_path, vault, monkeypatch):
    from yunyi_core.agent import workspace_dispatch, web, workspaces

    calls = []

    def no_workspace(*args, **kwargs):
        raise AssertionError("网页核对不应解析工作目录")

    async def web_fetch(url: str) -> str:
        calls.append(url)
        return "GitHub Copilot 代码审查测试页面内容"

    monkeypatch.setattr(workspace_dispatch, "resolve_workspace", no_workspace)
    monkeypatch.setattr(workspaces, "_DIRECT", workspaces._DIRECT_WINDOWS)
    monkeypatch.setattr(web, "web_fetch", web_fetch)
    prompt = f"请核对这个来源刚发布的变化，分析它和我最近聊到的「first」有什么关系。来源：{RECOMMENDATION_URL}"
    assert list(workspaces.user_path_mentions(prompt, windows=True)) == []
    from pathlib import PureWindowsPath
    real_path = r"C:\D_Merged_From_D\project\first-party\yunyi"
    assert [PureWindowsPath(path) for path in workspaces.user_path_mentions(
        f'"{real_path}" 分析一下，这是一个什么项目？来源：{RECOMMENDATION_URL}', windows=True,
    )] == [PureWindowsPath(real_path)]
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": RECOMMENDATION_URL}},
        {"kind": "text", "text": "已核对 GitHub Copilot 页面。"},
    ]
    with harness(tmp_path, vault, steps=steps) as (app, _):
        question = app.handlers["chat.send"](text=prompt)["id"]
        assert reply(app, question)["body"] == "已核对 GitHub Copilot 页面。"
        assert calls == [RECOMMENDATION_URL]
        with app.store.connect() as db:
            assert db.execute("SELECT workdir FROM agent_run WHERE question=?", (question,)).fetchone()[0] == ""
            assert db.execute("SELECT 1 FROM agent_step WHERE title='web_fetch'").fetchone()
        assert not any(s["kind"] in ("config", "execution_trust") for s in app.handlers["timeline"]()["surfaces"])


def test_url_and_explicit_project_use_independent_tool_scopes(tmp_path, vault, monkeypatch):
    from yunyi_core.agent import workspace_dispatch, web, workspaces

    root = tmp_path / "workspace"
    root.mkdir()
    (root / "README.md").write_text("本地项目标识 local-only-marker", encoding="utf-8")
    calls = []

    def resolve(*args, **kwargs):
        calls.append("resolve")
        return workspaces.resolve_workspace(*args, **kwargs)

    async def web_fetch(url: str) -> str:
        assert url == RECOMMENDATION_URL
        calls.append("web")
        return "公开网页标识 web-only-marker"

    def answer(body):
        text = json.dumps(body, ensure_ascii=False)
        assert "local-only-marker" in text and "web-only-marker" in text
        return {"kind": "text", "text": "网页和本地项目均已核对。"}

    monkeypatch.setattr(workspace_dispatch, "resolve_workspace", resolve)
    monkeypatch.setattr(web, "web_fetch", web_fetch)
    steps = [
        {"kind": "tool", "name": "web_fetch", "args": {"url": RECOMMENDATION_URL}},
        {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}},
        answer,
    ]
    with harness(tmp_path / "app", vault, steps=steps) as (app, _):
        grant(app)
        question = app.handlers["chat.send"](text=f'比较 "{root}" 的项目和公开网页：{RECOMMENDATION_URL}')["id"]
        assert reply(app, question)["body"] == "网页和本地项目均已核对。"
        assert calls == ["web", "resolve"]
        assert not app.config.get("local_workspace")["configured"]


def test_explicit_read_rejects_delivery_before_first_local_access(tmp_path, vault, monkeypatch):
    root = tmp_path / "workspace"
    root.mkdir()

    def not_called(*args, **kwargs):
        raise AssertionError("只读检查不能下载文件")

    def answer(body):
        assert "本轮只读分析" in json.dumps(body, ensure_ascii=False)
        return {"kind": "text", "text": "未执行下载。"}

    monkeypatch.setattr(tools, "fetch_download", not_called)
    with harness(tmp_path / "app", vault, steps=[
        {"kind": "tool", "name": "download_file", "args": {"url": RECOMMENDATION_URL}}, answer,
    ]) as (app, _):
        grant(app)
        question = app.handlers["chat.send"](text=f'"{root}" 只读分析项目')["id"]
        assert reply(app, question)["body"] == "未执行下载。"
        with app.store.connect() as db:
            assert db.execute("SELECT workdir FROM agent_run WHERE question=?", (question,)).fetchone()[0] == ""


def test_invalid_explicit_write_never_falls_back_to_configured_project(tmp_path, vault):
    default = tmp_path / "default"
    default.mkdir()
    page = default / "README.md"
    page.write_text("保留原文", encoding="utf-8")
    missing = tmp_path / "missing-project"
    with harness(tmp_path / "app", vault, steps=[
        {"kind": "tool", "name": "write_file", "args": {"path": "README.md", "content": "不能写入"}},
        {"kind": "text", "text": "项目目录不可用。"},
    ]) as (app, _):
        grant(app)
        app.config.set("local_workspace", str(default))
        question = app.handlers["chat.send"](text=f'"{missing}" 修改 README.md')["id"]
        assert "不会改用默认目录" in reply(app, question)["body"]
        assert page.read_text(encoding="utf-8") == "保留原文"
        assert not missing.exists()


def test_redraw_inherits_last_project_and_then_reads_new_project(tmp_path, vault):
    first, other = tmp_path / "project-a", tmp_path / "project-b"
    for path, text in ((first, "项目A架构资料"), (other, "项目B架构资料")):
        path.mkdir()
        (path / "README.md").write_text(text, encoding="utf-8")

    def verified(text):
        def answer(body):
            assert text in body["messages"][-1]["content"]
            architecture = {"type": "panel", "title": "项目架构", "layout": {
                "type": "diagram", "kind": "architecture", "direction": "right",
                "nodes": [{"id": "ui", "label": "界面"}, {"id": "core", "label": "核心"}],
                "edges": [{"from": "ui", "to": "core"}],
            }}
            return {"kind": "text", "text": json.dumps({"body": text, "component": architecture}, ensure_ascii=False)}
        return answer

    read = {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}}
    with harness(tmp_path / "app", vault, steps=[read, verified("项目A架构资料"),
                                                read, verified("项目A架构资料"),
                                                read, verified("项目B架构资料")]) as (app, _):
        grant(app)
        prompts = [f'"{first}" 我画一下这个项目的架构图。', "重新画一下", f'"{other}" 按这个项目的代码重新画一下']
        for prompt, expected in zip(prompts, [first, first, other]):
            q = app.handlers["chat.send"](text=prompt)["id"]
            assert reply(app, q)["body"] in {"项目A架构资料", "项目B架构资料"}
            with app.store.connect() as db:
                assert db.execute("SELECT workdir FROM agent_run WHERE question=?", (q,)).fetchone()[0] == str(expected)
        assert not app.config.get("local_workspace")["configured"]
        assert not any(s["kind"] in ("execution_trust", "config") for s in app.handlers["timeline"]()["surfaces"])


def test_global_grant_can_build_result_across_three_directories(tmp_path, vault):
    import os
    import re
    import shlex
    import sys
    import time

    source, scratch, destination = (tmp_path / name for name in ("source-project", "tmp", "output"))
    for folder in (source, scratch, destination):
        folder.mkdir()
    (source / "README.md").write_text("证据", encoding="utf-8")
    script = scratch / "build-result.py"
    report = destination / "report.txt"
    code = ("from pathlib import Path\nimport sys\n"
            "Path(sys.argv[2]).write_text(Path(sys.argv[1]).read_text(encoding='utf-8'), encoding='utf-8')\n")
    args = [sys.executable, str(script), str(source / "README.md"), str(report)]
    command = ("& " + " ".join("'" + arg.replace("'", "''") + "'" for arg in args)
               if os.name == "nt" else shlex.join(args))

    def verify_command(body):
        assert "证据" in body["messages"][-1]["content"]
        return {"kind": "tool", "name": "write_file", "args": {"path": str(script), "content": code}}

    def check_command(body):
        command_id = re.search(r"ID: ([\w-]+)", body["messages"][-1]["content"]).group(1)
        status = source / ".pydantic-ai-harness" / "shell" / command_id / "status.json"
        for _ in range(100):
            if status.exists() and json.loads(status.read_text(encoding="utf-8"))["exit_code"] is not None:
                break
            time.sleep(0.05)
        return {"kind": "tool", "name": "check_command", "args": {"command_id": command_id}}

    def verify_done(body):
        assert "[status: finished]" in body["messages"][-1]["content"]
        assert report.read_text(encoding="utf-8") == "证据"
        return {"kind": "text", "text": "已生成报告。"}

    with harness(tmp_path / "app", vault, steps=[
        {"kind": "tool", "name": "read_file", "args": {"path": "README.md"}},
        verify_command,
        {"kind": "tool", "name": "start_command", "args": {"command": command}},
        check_command, verify_done,
    ]) as (app, _):
        grant(app)
        q = app.handlers["chat.send"](text=(
            f'读取 "{source}" 的内容，不要修改源码，写临时脚本并运行，将产物输出到 "{destination}"。'
        ))["id"]
        assert reply(app, q)["body"] == "已生成报告。"
        assert script.read_text(encoding="utf-8") == code
        assert report.read_text(encoding="utf-8") == "证据"
        assert (source / "README.md").read_text(encoding="utf-8") == "证据"
        assert not any(s["kind"] in ("execution_trust", "config") for s in app.handlers["timeline"]()["surfaces"])
