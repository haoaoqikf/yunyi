## Why

Search finds useful references, but a denied or slow first source can leave exploration without evidence.

## What Changes

- Try a bounded group of distinct public hosts together and report typed read failures.
- Read genuine World Bank observations through a bounded public dataset adapter, without relaxing web URL or query privacy rules.
- Keep the existing ranking, persistence, and display behavior.

## Capabilities

### Modified Capabilities

- `discovery`: recover from failed reads and verify structured public observations.

## Impact

Python core and local regression tests. No UI or schema changes.
