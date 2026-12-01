# acp-delegation Specification

## Purpose
让用户在原对话中把明确授权的本地项目任务交给 Claude Code，确认工作目录和工具操作并查看进展、结果与取消状态。

## Requirements

### Requirement: 明确授权后委托 Claude Code

云仪 SHALL 在用户明确委托并确认工作目录后，通过 ACP v1 把任务交给本机 Claude Code。委托 SHALL 仅包含该任务所需的目标、相关材料和已授权目录，并使用 Claude Code 自身的执行配置。

#### Scenario: 委托本地工作目录的任务

- **WHEN** 用户提出执行请求并确认本地工作目录
- **THEN** 云仪启动该任务并将进度关联到原对话和对应事项

#### Scenario: 未确认工作目录

- **WHEN** 用户提出执行请求但未确认目录
- **THEN** 云仪提示选择并确认目录，并保持任务等待状态

### Requirement: 在原对话中确认工具权限

云仪 SHALL 在原对话中显示 Claude Code 的工具授权请求及其目标，由用户允许或拒绝。涉及实际副作用的操作 SHALL 遵守任务授权与适用的工具权限。

#### Scenario: 拒绝写入

- **WHEN** Claude Code 请求写入文件且用户拒绝
- **THEN** 该写入未发生，原对话显示拒绝结果

### Requirement: 进度、取消与中断

云仪 SHALL 在同一条对话中显示任务进度和结果，允许用户取消。连接中断时 SHALL 保留已知进展和任务状态，重试由用户明确发起。

#### Scenario: 执行中取消

- **WHEN** 用户取消正在运行的任务
- **THEN** 云仪向执行器发出取消请求，保留已收到的结果并更新任务状态

#### Scenario: 执行器进程中断

- **WHEN** 执行器在结果回传前退出
- **THEN** 原对话显示中断及最后已知进展，后续执行等待用户重新委托
