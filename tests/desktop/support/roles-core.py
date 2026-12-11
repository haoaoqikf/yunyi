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
import city_workbench_review


def make_service(*args, **kwargs):
    feeds = ()
    fetch = None
    if SLOW_RESEARCH:
        from datetime import datetime, timezone
        from email.utils import format_datetime
        from yunyi_core.discovery_feeds import Feed

        feeds = (Feed("NorthPulse 演练公告", "https://research.example.test/feed", ("research.example.test",)),)

        def fetch(_url):
            # Transport is synthetic; matching, ranking and draft behavior are production.
            stamp = format_datetime(datetime.now(timezone.utc))
            return (f"<rss version='2.0'><channel><title>演练公告</title><item>"
                    f"<title>NorthPulse publishes a revised capacity bulletin</title>"
                    f"<link>https://research.example.test/power-revision</link>"
                    f"<description>The revised report adds capacity plan evidence for the North Region project.</description>"
                    f"<pubDate>{stamp}</pubDate></item></channel></rss>").encode("utf-8")
    service = Service(*args, discovery_feeds=feeds, discovery_fetch=fetch,
                      structured_domains={"finance": finance_review, "inspection": inspection_review,
                                          "school": school_review, "rail": rail_review, "ai_research": ai_workbench_review, "city": city_workbench_review}, **kwargs)
    if SLOW_CITY:
        from threading import Event
        original_city = city_workbench_review.project
        def blocked_city(sources, selection, read):
            if selection["hold"]:
                Event().wait(60)
            return original_city(sources, selection, read)
        city_workbench_review.project = blocked_city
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


SLOW_CITY = "--slow-city" in sys.argv
SLOW_RAIL = "--slow-rail" in sys.argv
SLOW_RESEARCH = "--slow-research" in sys.argv


if __name__ == "__main__":
    if SLOW_CITY:
        sys.argv.remove("--slow-city")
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
