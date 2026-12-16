"""Deterministic HTTP/E2E fixture; the real model uses the separate live gate."""
import argparse
import json
from pathlib import Path
import sys
import time
from types import ModuleType

if sys.platform != "win32":
    for name in ("win32api", "win32con", "win32job"):
        sys.modules[name] = ModuleType(name)
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/core/tests"))
from fixtures.fake_provider import FakeProvider
from yunyi_core import service
from yunyi_core.__main__ import main
from yunyi_core.agent import runtime
from yunyi_core.storage import Store, save_setting

parser = argparse.ArgumentParser()
parser.add_argument("--data-dir", required=True, type=Path)
path = parser.parse_args().data_dir.resolve()
assert path.parent.name.startswith("yunyi-delivery-")

class FixtureVault:
    def __init__(self, _):
        pass

    def get(self, key):
        return "fixture-not-a-secret" if key == "visual-workspace" else None


def gate(filename, output):
    def unlock(_):
        end = time.monotonic() + 12
        while not (path / filename).exists() and time.monotonic() < end:
            time.sleep(.025)
        assert (path / filename).exists(), filename
        return output
    return unlock


steps = [
    {"kind": "tool", "name": "plan_visual_workspace", "args": {
        "titles": ["营收", "净利润"], "opening": "目前可核对的是营收。",
    }},
    gate("show-revenue", {"kind": "tool", "name": "deliver_visual", "args": {
        "title": "营收", "layout": {
            "type": "chart", "kind": "bar", "title": "营收",
            "x": {"label": "年度"}, "y": {"label": "营收", "unit": "亿元"}, "categories": ["2023", "2024"],
            "series": [{"label": "样例", "values": [5, 7]}],
        },
    }}),
    gate("finish-answer", {"kind": "text", "text": "核对完成：营收由五增至七，尚无净利润数据。"}),
]

service.Vault = FixtureVault
if sys.platform != "win32":
    from pydantic_ai.capabilities import LocalWorkspace
    runtime.WindowsWorkspace = LocalWorkspace
with FakeProvider("openai", steps, concurrent_steps=True) as provider:
    with Store(path).connect() as db:
        db.execute("INSERT INTO provider VALUES (?,?,?,?,?)", (
            "visual-workspace", "流式图表验收", "openai", provider.base_url,
            json.dumps([{"id": "fake", "context_window": 262144}]),
        ))
        save_setting(db, "model", {"id": "visual-workspace", "model": "fake"})
    sys.argv = [sys.argv[0], "--data-dir", str(path)]
    main()
