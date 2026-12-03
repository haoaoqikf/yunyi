## Why

旧对话中的能力自述与当前工作目录状态导致云仪把暂时无法执行说成产品不支持。配置完成后还需要用户重述任务，增加了交互成本，也让已有的本地工具难以被发现和使用。

## What Changes

- 按运行时状态回答能力问题。
- 在工作目录配置完成后继续原本地任务。
- 依据工具记录说明预算停止时的进度。

## Capabilities

### New Capabilities

### Modified Capabilities

- `local-execution`
- `acp-delegation`

## Impact

核心对话、配置实例、运行时和验证；复用现有桌面协议。
