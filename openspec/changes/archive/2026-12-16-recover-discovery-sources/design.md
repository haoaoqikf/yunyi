## Context

Discovery finds URLs before asking the model to read a source. The current read tool silently returns an empty object on failure.

## Goals / Non-Goals

Read a small diverse batch in one tool round. Do not use search snippets, evade barriers, or let the model set arbitrary data endpoints. Keep task cancellation and ranking unchanged.

## Decisions

Use typed transient failures and cache each attempt in the current run. For a discovered World Bank indicator, constrain requests to registered public parameters; validate official observations as data, not as webpage quotes.

## Risks / Trade-offs

Parallel reads add limited traffic; bound by source, host, and timeout. Official APIs can also fail, so keep the regular source pool available.
