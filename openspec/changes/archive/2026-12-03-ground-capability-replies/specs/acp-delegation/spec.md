## MODIFIED Requirements

### Requirement: 明确授权后委托 Claude Code

云仪 SHALL 在用户明确委托并确认工作目录后，通过 ACP v1 把任务交给本机 Claude Code。委托目标 SHALL 可由对话中的业务工具准备，准备后仍需用户确认工作目录才能启动。委托 SHALL 仅包含该任务所需的目标、相关材料和已授权目录，并使用 Claude Code 自身的执行配置。

#### Scenario: 委托本地工作目录的任务

- **WHEN** 用户提出委托请求并确认本地工作目录
- **THEN** 云仪启动该任务并将进度关联到原对话和对应事项

#### Scenario: 未确认工作目录

- **WHEN** 用户提出委托请求但未确认目录
- **THEN** 云仪提示选择并确认目录，并保持任务等待状态

#### Scenario: 本地任务转为委托

- **WHEN** 云仪说明本地进展和剩余目标，且用户选择把剩余工作委托给 Claude Code
- **THEN** 云仪准备委托目标，在用户确认目录并通过执行授权后启动
