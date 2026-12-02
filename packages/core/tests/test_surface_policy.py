"""承载空间策略：只由操作后果决定，模型与界面都不参与。"""

from yunyi_core import surface_policy as policy


def test_removal_and_commands_need_a_modal(tmp_path):
    assert policy.approval("move_to_trash", {"paths": ["旧稿.txt"]}, str(tmp_path)) == "modal"
    assert policy.approval("start_command", {"command": "dir"}, str(tmp_path)) == "modal"
    assert policy.approval("run_command", {"command": "dir"}, str(tmp_path)) == "modal"


def test_plain_write_stays_inline(tmp_path):
    target = tmp_path / "新稿.md"
    assert policy.approval("write_file", {"path": "新稿.md"}, str(tmp_path)) == "inline"
    assert not target.exists()


def test_overwriting_an_existing_file_needs_a_modal(tmp_path):
    (tmp_path / "已有.md").write_text("旧内容", encoding="utf-8")
    assert policy.approval("write_file", {"path": "已有.md"}, str(tmp_path)) == "modal"
    assert policy.approval("edit_file", {"path": "已有.md"}, str(tmp_path)) == "modal"


def test_unknown_tool_defaults_to_inline(tmp_path):
    assert policy.approval("remember_preference", {}, str(tmp_path)) == "inline"
    assert policy.approval("write_file", {"path": "x.md"}, "") == "inline"


def test_secret_config_needs_a_modal():
    assert policy.config("secret") == "modal"
    assert policy.config("path") == "inline"
    assert policy.config("text") == "inline"
