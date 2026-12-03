## Why

云仪需要按用户意图运行自建后台任务，业务脚本由用户数据目录承载。

## What Changes

- 移除内置 PR 跟进。
- 增加通用调度、执行和投递。
- 停止后台记忆候选逐条确认。

## Capabilities

### New Capabilities

- `background-tasks`

### Modified Capabilities

- `conversation-memory`
- `pr-follow-up`

## Impact

涉及核心、共享交互、数据及文档。
