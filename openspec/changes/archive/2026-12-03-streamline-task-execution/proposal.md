## Why

执行进度分散在消息和时间线末尾，调用状态重复，固定调用次数会提前截停任务。用户也难以从原问题回查执行结果。

## What Changes

- 在原问题下方合并执行进度、操作与可回看的步骤。
- 移除固定的回答依据折叠区以及模型请求和工具调用次数上限。

## Capabilities

### Modified Capabilities

- `local-execution` 更新运行停止规则和进度呈现。
- `interaction-surfaces` 更新执行实例的进度投影。
- `rich-replies` 更新来源呈现。

## Impact

影响桌面、核心运行时和共享协议。
