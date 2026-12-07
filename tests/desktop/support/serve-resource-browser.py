"""Start real core for resource acceptance without Windows process execution."""

import json
from pathlib import Path
import sys
import webbrowser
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

if "--data-dir" in sys.argv:
    root = Path(sys.argv[sys.argv.index("--data-dir") + 1]).resolve(strict=True)
    if not root.name.startswith("yunyi-resource-e2e-"):
        raise SystemExit("资源验收只能使用隔离目录")

    def reveal_external(url, new=0, **_):
        # Replace only the OS browser launch. URL validation and dispatch
        # still run inside the ordinary Service.browser.open operation.
        assert url in ("https://example.test/yunyi-resource-audit", "https://example.test/next") and new == 2
        (root / "external-link.json").write_text(json.dumps({"url": url, "new": new}))
        return True

    webbrowser.open = reveal_external

from yunyi_core.__main__ import main

main()
