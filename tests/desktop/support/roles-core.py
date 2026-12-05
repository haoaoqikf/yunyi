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
import rail_review
import ai_workbench_review


def make_service(*args, **kwargs):
    service = Service(*args, discovery_feeds=(),
                      structured_domains={"finance": finance_review, "inspection": inspection_review,
                                          "school": school_review, "rail": rail_review, "ai_research": ai_workbench_review}, **kwargs)
    if SLOW_RESEARCH:
        from time import sleep
        original_research = ai_workbench_review.project

        def controlled_research(sources, selection, read):
            if selection["hold"]:
                sleep(3)
            return original_research(sources, selection, read)
        ai_workbench_review.project = controlled_research
    if SLOW_RAIL:
        from threading import Event
        original = rail_review.project

        def controlled_project(sources, selection, read):
            if selection["hold"]:
                # Just the fixture can park this work; the browser kills/restarts the process.
                Event().wait(60)
            return original(sources, selection, read)
        rail_review.project = controlled_project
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


SLOW_RAIL = "--slow-rail" in sys.argv
SLOW_RESEARCH = "--slow-research" in sys.argv


if __name__ == "__main__":
    if SLOW_RESEARCH:
        sys.argv.remove("--slow-research")
    if SLOW_RAIL:
        sys.argv.remove("--slow-rail")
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
