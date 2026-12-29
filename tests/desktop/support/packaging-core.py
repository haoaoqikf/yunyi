"""Linux-only frozen acceptance entry; never used by the installed application."""
import os
import sys
from types import ModuleType

if os.name == "nt":
    raise SystemExit("Use the actual production core on Windows.")
for name in ("win32api", "win32con", "win32job"):
    sys.modules[name] = ModuleType(name)

from yunyi_core import role_server, service
from yunyi_core.agent import runtime
from yunyi_core.__main__ import main
from pydantic_ai.capabilities import LocalWorkspace

runtime.WindowsWorkspace = LocalWorkspace


class FixtureVault:
    def __init__(self):
        self.values = {}

    def get(self, key):
        return self.values.get(key)

    def put(self, key, value):
        if value:
            self.values[key] = value
        else:
            self.values.pop(key, None)


def factory(directory, emit, **kwargs):
    app = service.Service(directory, emit, FixtureVault(), discovery_feeds=(),
                          discovery_explore=False, **kwargs)
    app.discovery.tick = lambda: None
    app.discovery.ranking.tick = lambda: None
    return app


original = role_server.gateway
role_server.gateway = lambda data, descriptor, **kw: original(
    data, descriptor, service_factory=factory, **kw)

if __name__ == "__main__":
    main()
