"""Production core transport, with Linux-only Windows import adapters."""
import sys
from types import ModuleType


if sys.platform != "win32":
    class UnavailableWindowsAPI(ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            raise RuntimeError("Windows native operation is outside this browser/core scenario")

    for module in ("win32api", "win32con", "win32job"):
        sys.modules[module] = UnavailableWindowsAPI(module)


if __name__ == "__main__":
    from yunyi_core import __main__ as entry
    from yunyi_core.service import Service

    def offline_service(*args, **kwargs):
        return Service(*args, discovery_feeds=(), **kwargs)

    # No model/feeds are needed by this deterministic, read-only business scenario.
    entry.Service = offline_service
    entry.main()
