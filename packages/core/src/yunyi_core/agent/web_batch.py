"""Bounded fan-out for independent public searches and evidence reads."""

import asyncio
import logging
from time import monotonic

MAX_SEARCH_BATCH = 3
MAX_READ_BATCH = 4
SEARCH_DEADLINE = 16
READ_DEADLINE = 8
READ_GRACE = 0.25
log = logging.getLogger(__name__)


async def collect_batch(items, worker, *, deadline, usable, phase, enough=None, cancelled=None):
    """Return completed outcomes by input key; cancel the unfinished tail.

    A read may stop after enough usable evidence and a brief grace period.
    Search waits for each independent query, but only within its shared deadline.
    Unexpected errors propagate, and cancellation always cancels/joins children.
    """
    start = monotonic()
    first = None
    end = start + deadline
    done_values = {}
    keys = {asyncio.create_task(worker(item)): item for item in items}
    pending = set(keys)
    count = 0
    try:
        while pending:
            if cancelled is not None and cancelled():
                break
            remaining = max(0, end - monotonic())
            done, pending = await asyncio.wait(
                pending, timeout=min(remaining, 0.10) if cancelled is not None else remaining,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if not done:
                if monotonic() >= end:
                    break
                continue
            for task in done:
                value = task.result()
                done_values[keys[task]] = value
                if usable(value):
                    count += 1
                    if first is None:
                        first = monotonic()
            if enough is not None and count >= enough:
                end = min(end, monotonic() + READ_GRACE)
        return done_values
    finally:
        for task in keys:
            if not task.done():
                task.cancel()
        if keys:
            await asyncio.gather(*keys, return_exceptions=True)
        # Counts and elapsed times only; no URLs, search terms or private data.
        log.debug("public web %s requested=%d usable=%d finished=%d first_ms=%s total_ms=%d",
                  phase, len(keys), count, len(done_values),
                  "none" if first is None else round((first - start) * 1000),
                  round((monotonic() - start) * 1000))
