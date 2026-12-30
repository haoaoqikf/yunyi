import asyncio
from threading import Event
from types import SimpleNamespace

from yunyi_core.role_mobile import MOBILE_METHODS
from yunyi_core.role_server import Requests
from yunyi_core.role_web import WEB_METHODS
from yunyi_core.rpc_policy import CONTROL, READS, is_control
from yunyi_core.service import Service


def test_registered_rpc_boundaries(tmp_path, vault):
    service = Service(tmp_path, lambda *args: None, vault, defer_polling=True)
    try:
        registered = set(service.handlers)
        assert READS | CONTROL <= registered
        assert READS.isdisjoint(CONTROL | {"surface.act"})
        # New handlers need an explicit decision about both remote clients.
        assert registered - WEB_METHODS == {"browser.open"}
        assert WEB_METHODS <= registered
        assert MOBILE_METHODS <= WEB_METHODS
        assert WEB_METHODS - MOBILE_METHODS == {
            "provider.save", "provider.delete", "provider.select", "provider.test",
            "config.list", "config.undo", "config.history", "surface.act", "memory.save",
            "workspace.configure", "background.save", "acp.default", "acp.install", "acp.probe",
            "adapter.configure", "task.prepare", "task.confirm", "task.permission",
        }
    finally:
        service.close()


def test_only_stop_actions_use_control_workers():
    assert is_control({"method": "surface.act", "params": {"action": "stop"}})
    assert not is_control({"method": "surface.act", "params": {"action": "approve"}})
    assert not is_control({"method": "chat.send", "params": {"action": "stop"}})


def test_control_requests_bypass_saturated_workers_and_keep_receipts(store):
    calls = []
    methods = ["chat.stop", "agent.cancel", "background.stop_run", "task.cancel",
               "trust.emergency_stop", "surface.act"]
    service = SimpleNamespace(store=store, handlers={
        method: lambda **params: calls.append(params) for method in methods
    })
    requests = Requests(service)
    release = Event()

    async def check():
        for method in methods:
            packet = dict(version=1, kind="request", method=method, id=method,
                          params={"action": "stop"} if method == "surface.act" else {})
            first = await asyncio.wait_for(requests.invoke(packet), timeout=3)
            assert "error" not in first
            assert await requests.invoke(packet) == first
        assert len(calls) == len(methods)

    try:
        for _ in range(requests.work._max_workers):
            requests.work.submit(release.wait, 15)
        asyncio.run(check())
    finally:
        release.set()
        requests.close()
