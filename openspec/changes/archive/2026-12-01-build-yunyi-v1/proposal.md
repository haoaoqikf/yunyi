## Why

用户需要持续跟进正在等待的事项，重要变化出现时才被提醒，并能在原对话中接着问。首版聚焦一个已授权的 GitHub 仓库，目标是减少用户反复查看 PR 进展的负担。

## What Changes

- 交付 Windows x64 单机应用。关闭窗口后驻留托盘，重开时接续唯一一条连续对话。
- 由云仪管理供应商配置、模型调用、对话与上下文。支持 Anthropic Messages 和 OpenAI Chat Completions 兼容接口。可手动添加供应商，也可一次性导入本机 Claude Code 的地址和模型，并按用户选择复制密钥。
- 只读跟进用户在授权仓库中关注的 PR。把重要变化、通知反馈、事项进展和可纠正的记忆关联到原对话。
- 在同一条回答中展示文字和交互柱状图，支持查看当天的 PR 明细及数据覆盖范围。
- 通过 ACP v1 向 Claude Code 委托用户明确提出的本地任务，在同一条对话中呈现授权、进度、取消和结果。Claude Code 使用自己的执行配置。

## Capabilities

### New Capabilities

- `desktop-runtime` — Windows 安装、托盘常驻和本地核心运行。
- `model-providers` — 供应商和模型管理、密钥配置、Claude Code 导入与直接模型调用。
- `conversation-memory` — 连续对话、事项上下文和用户可控记忆。
- `pr-follow-up` — GitHub PR 只读采集、事项跟进、提醒和反馈。
- `rich-replies` — 正文、柱状图和日期明细联动。
- `acp-delegation` — Claude Code 执行委托及任务生命周期。

### Modified Capabilities

## Impact

- 新增 Monorepo 中的桌面应用、Python 核心和共享协议。SQLite 持久化业务状态，Windows 凭据管理器保存密钥。
- 外部依赖包括用户授权的 GitHub 仓库、用户为云仪配置的模型端点，以及本机 Claude Code ACP 适配器。
- 首版面向开发者日常自用，验收采用固定事件回放和 Windows 开发机实测。服务端、移动端和多端同步属于后续版本。[实施计划](../../../../docs/PLANS.md)
