"""Use production core and transport with deterministic, local scenario adapters."""
from pathlib import Path
from threading import Lock
import runpy
import sys

sys.dont_write_bytecode = True
runpy.run_path(str(Path(__file__).with_name("supply-core.py")))

from yunyi_core import __main__ as entry
from yunyi_core.service import Service

import finance_review
import inspection_review
import school_review


def make_service(*args, **kwargs):
    service = Service(*args, discovery_feeds=(),
                      structured_domains={"finance": finance_review, "inspection": inspection_review,
                                          "school": school_review}, **kwargs)
    if "--fail-first-plan" in sys.argv:
        read = service.supply_analyses._read
        lock = Lock()
        failed = False

        def fail_first_plan(resource):
            nonlocal failed
            with lock:
                if not failed and resource["kind"] == "pdf":
                    failed = True
                    raise OSError("Controlled transient drawing read failure")
            return read(resource)

        service.supply_analyses._read = fail_first_plan
    return service


if __name__ == "__main__":
    if "--fail-first-plan" in sys.argv:
        # Keep the test-only option out of the production CLI parser.
        make = make_service
        def with_fault(*args, **kwargs):
            sys.argv.append("--fail-first-plan")
            try:
                return make(*args, **kwargs)
            finally:
                sys.argv.pop()
        sys.argv.remove("--fail-first-plan")
        entry.Service = with_fault
    else:
        entry.Service = make_service
    entry.main()
