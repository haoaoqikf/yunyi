"""Start real core for resource acceptance without Windows process execution."""

import sys
from types import ModuleType

if sys.platform != "win32":
    class UnavailableWindowsAPI(ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            raise RuntimeError("Windows process APIs are outside this acceptance test")

    for module in ("win32api", "win32con", "win32job"):
        sys.modules[module] = UnavailableWindowsAPI(module)

if sys.argv[1:2] == ["--pytest"]:
    import pytest

    sys.exit(pytest.main(sys.argv[2:]))

from yunyi_core.__main__ import main

main()
