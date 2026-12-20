# Desktop-authored composition

## Why

The existing canvas reserved an overview but chose equal columns based on the number of charts. The agent needs to express a different visual argument for different intent, while preserving readability and existing data.

## What changes

- Carry current desktop content dimensions as a separate bounded context value.
- Give the agent explicit horizontal and vertical placement, article text as a positioned component, and reading order in the same generation.
- Reuse validated chart state and preserve a safe reading fallback. Do not execute model-authored styles or program code.
