import json
import os
import subprocess
import sys

from yunyi_core.config import Config
from yunyi_core.protocol import validator
from yunyi_core.storage import Store


def test_core_data_directory_precedence(tmp_path):
    env = {**os.environ, "USERPROFILE": str(tmp_path), "HOME": str(tmp_path)}
    env.pop("YUNYI_DATA_DIR", None)
    override = tmp_path / "override"
    explicit = tmp_path / "explicit"
    cases = [
        ([], env, tmp_path / ".yunyi"),
        ([], {**env, "YUNYI_DATA_DIR": str(override)}, override),
        (["--data-dir", str(explicit)], {**env, "YUNYI_DATA_DIR": str(override)}, explicit),
    ]
    for arguments, environment, directory in cases:
        process = subprocess.run(
            [sys.executable, "-m", "yunyi_core", *arguments],
            input=b"",
            capture_output=True,
            check=True,
            timeout=45,
            env=environment,
        )
        assert json.loads(process.stdout.splitlines()[0])["name"] == "ready"
        assert (directory / "yunyi.sqlite3").is_file()


def run_core(data_dir, requests):
    frames = "\n".join(json.dumps(r, ensure_ascii=False) for r in requests) + "\n"
    process = subprocess.run(
        [sys.executable, "-m", "yunyi_core", "--data-dir", str(data_dir)],
        input=frames,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
        timeout=45,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    messages = [json.loads(line) for line in process.stdout.splitlines()]
    assert all(validator.is_valid(m) for m in messages)
    return {m["id"]: m for m in messages if m["kind"] == "response"}


def test_core_entry_rejects_invalid_frame_and_correlates_following_requests(tmp_path):
    requests = [
        {
            "version": 1,
            "kind": "request",
            "method": "status",
            "id": "握手",
            "params": {},
        },
        {
            "version": 1,
            "kind": "request",
            "method": "no-such-method",
            "id": "二",
            "params": {},
        },
    ]
    frames = (
        "invalid\n"
        + "\n".join(json.dumps(r, ensure_ascii=False) for r in requests)
        + "\n"
    )
    process = subprocess.run(
        [sys.executable, "-m", "yunyi_core", "--data-dir", str(tmp_path)],
        input=frames,
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
        timeout=45,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    messages = [json.loads(line) for line in process.stdout.splitlines()]
    assert all(validator.is_valid(m) for m in messages)
    assert {m["name"] for m in messages if m["kind"] == "event"} == {"ready", "notice"}
    replies = {m["id"]: m for m in messages if m["kind"] == "response"}
    assert replies["握手"]["result"] == {"ready": True}
    assert "未知" in replies["二"]["error"]


def test_config_requests_are_reachable_over_the_wire(tmp_path, vault):
    """界面通过 passthrough 调用的是同一套方法名，这里按协议帧验证。"""
    work = tmp_path / "work"
    work.mkdir()
    store = Store(tmp_path / "data")
    config = Config(store, vault)
    ref = config.form_ref(config.item("local_workspace"))
    with store.connect() as db:
        db.execute(
            "INSERT INTO surface(id,kind,origin,payload,state,ref) VALUES (?,?,?,?,?,?)",
            (
                "config:1",
                "config",
                "model",
                json.dumps({"item": "local_workspace"}, ensure_ascii=False),
                "待确认", ref,
            ),
        )
    listing = run_core(tmp_path / "data", [
        {"version": 1, "kind": "request", "method": "config.list", "id": "1", "params": {}},
    ])
    replies = run_core(
        tmp_path / "data",
        [
            {
                "version": 1,
                "kind": "request",
                "method": "surface.act",
                "id": "2",
                "params": {
                    "id": "config:1",
                    "action": "submit",
                    "revision": 0,
                    "value": str(work),
                    "via": "form",
                },
            },
        ],
    )
    items = {item["name"]: item for item in listing["1"]["result"]["items"]}
    assert items["local_workspace"]["configured"] is False
    assert replies["2"]["result"]["applied"] is True
    assert replies["2"]["result"]["surface"]["state"] == "已完成"

    # 核心按行并发处理请求，撤销单独一轮，避免与写入竞争。
    undone = run_core(
        tmp_path / "data",
        [{"version": 1, "kind": "request", "method": "config.undo", "id": "3", "params": {}}],
    )
    assert undone["3"]["result"]["item"] == "local_workspace"
    assert undone["3"]["result"]["value"] == ""
