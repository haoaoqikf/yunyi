import json
import os
import subprocess
import sys

from yunyi_core.protocol import validator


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
