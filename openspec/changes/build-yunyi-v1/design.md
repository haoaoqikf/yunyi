## Context

仓库处于初始化阶段，应用、核心和共享协议将按 [Monorepo 规划](../../../ARCHITECTURE.md#仓库目录)建立。本变更的动机与能力范围见[提案](proposal.md)。首版在 Windows x64 单机上运行，Python 核心统一管理本地数据。

## Goals / Non-Goals

**Goals**

- 将模型请求、对话持久化、事项跟进和执行委托放在明确的模块边界内，避免更换供应商影响已保存的对话。
- 用一份可追溯的本地事项记录支撑提醒、问答与图表。

**Non-Goals**

- 服务端、移动端和多端同步属于后续交付。
- 通用执行由 Claude Code 承担。首版的问答供应商适配器专注于模型响应，ACP 客户端负责执行委托。

## Decisions

### 桌面宿主与本地协议

- `apps/desktop/` 使用 Tauri 2、Rust、React、TypeScript 和 Vite。Rust 启动打包成 Windows 可执行文件的 Python 核心，管理单实例、窗口、托盘和通知激活。关窗时隐藏窗口，退出时结束核心进程。安装包在一台干净的 Windows x64 环境验证。
- `packages/core/` 使用 Python、Pydantic、SQLAlchemy 和 Alembic。核心统一读写本机 SQLite，创建初始迁移。界面通过 Tauri 命令访问核心，Rust 与核心使用标准输入输出上的逐行 JSON 消息。
- `packages/protocol/` 保存版本化 JSON Schema 及两端共用样例。请求根据 ID 关联响应，异步消息供通知、回答和执行进度使用。凭据写入请求由应用设置显式触发，读取与诊断消息只返回配置状态。发布版界面资源随安装包分发。

### 独立的模型供应商配置

- SQLite 保存供应商 ID、名称、接口类型、API 基址、手动配置的模型 ID 列表以及当前默认的供应商与模型。设置页支持增删改、连接测试及默认选择。每个供应商的单把密钥以供应商 ID 为凭据标识写入 Windows 凭据管理器。删除供应商时清除关联凭据与默认选择。
- 导入读取 Claude Code 用户配置目录下的 `settings.json`，优先使用 `CLAUDE_CONFIG_DIR` 指定的目录。API 地址取 `env.ANTHROPIC_BASE_URL`，缺失时预填 Anthropic 默认地址。模型依次取 `env.ANTHROPIC_MODEL`、顶层 `model`、`env.ANTHROPIC_DEFAULT_SONNET_MODEL`。预览允许补全或修正这些值。用户明确勾选且确认时，核心可将 `env.ANTHROPIC_API_KEY` 直接写入新建供应商的凭据记录。预览只显示密钥有无。导入后的配置由云仪设置页维护。[Claude Code 配置](https://code.claude.com/docs/en/settings)
- 模型调用由 Python 核心直接发起。Anthropic 适配器使用 `anthropic` 的 Messages，OpenAI 适配器使用 `openai` 的 Chat Completions。两端显式使用已选供应商的基址、模型和凭据，并归一化成同一种文本回复和可展示的错误。连接测试发起一次使用所选模型的最小请求，失败的问答保留在原对话中并支持显式重试。每次请求开始时读取所选配置，切换的配置用于下一次请求。[Anthropic Python SDK](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/python) · [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [Windows 凭据管理](https://learn.microsoft.com/en-us/windows/win32/secauthn/credentials-management)

### 连续对话、事项和记忆

- 消息存入同一条时间线，用稳定的事项 ID 关联消息、事件、提醒、反馈和委托。请求先持久化，再调用供应商。失败或重启后可找到原消息，重试给原消息补上结果。
- 先用明确的 PR 标识和当前交互位置定位事项，再选最新的事项记录、适用的启用偏好、近期消息和必要的原文。相关事实与明确约束优先进入有界的请求上下文。多个事项都符合指代时询问用户。事项摘要由可追溯的记录生成，作为可以重建的派生数据。
- 偏好保存作用范围、来源、更新时间和启用状态。用户明确表达或确认后，偏好才用于将来提醒。用户停用事项的提醒规则后，该范围的通知判定同步采用停用状态。纠正或停用时使关联摘要失效，并排除被替代或停用规则的旧引用，避免旧聊天把规则重新激活。一次提醒反馈保留在该次反馈的范围内。

### GitHub 跟进、通知和图表

- 配置单个授权仓库和 GitHub 只读凭据。核心轮询被关注 PR 的状态和审查，跟踪用户作为作者时收到的修改请求。以 GitHub 返回的标识去重，用本地事务保存事件、事项和采集进度。首次采集建立状态基线，后续按游标继续，断网恢复后补拉。
- 当前提交收到有效的修改请求时，事项进入待处理。新提交后进入等待审查，关闭或合并后记录终态。仅在新进入待处理且事项提醒规则启用时发通知，保证重复采集复用同一条提醒记录。通知携带本地提醒标识，激活后定位原对话中的事项。用户可以查看所依据的事件和规则。
- 统计使用本地日期和已记录的待处理状态转换，同一 PR 在同一天计入一次。核心从同一次查询生成日期、数量、事项明细和覆盖范围。客户端使用 ECharts 渲染有类型定义的柱状图块，按日期打开本地明细。核心把相同的查询结果交给模型生成解释，兼容接口只需提供文本响应。通过协议校验的文字和本地构造的图表组合为一条回答。

### Claude Code 执行委托

- 核心使用本地 `claude-agent-acp` 通过标准输入输出建立 ACP v1 连接，以已验证握手的 0.113.0 作为首个验收版本。Claude Code 的鉴权和执行设置由它自身管理，云仪的问答供应商凭据由模型适配器单独使用。[ACP 传输规范](https://agentclientprotocol.com/protocol/v1/transports) · [适配器发布页](https://github.com/agentclientprotocol/claude-agent-acp/releases)
- 用户确认任务与目录后，核心创建内部 ACP 会话并提交本次目标和相关材料。会话 ID 关联到任务，`session/update` 转成原对话中的进度或结果。每个本地任务关联现有事项或自己的任务记录。
- Claude Code 使用需要用户确认副作用操作的权限配置。核心把 `session/request_permission` 的操作及目标转成原对话内的授权请求，返回用户的单次选择。通过 `session/cancel` 取消执行并记下最终状态。连接中断时保留已收到的结果，显示中断并等待用户重试。[ACP 工具授权](https://agentclientprotocol.com/protocol/v1/tool-calls) · [ACP 取消](https://agentclientprotocol.com/protocol/v1/prompt-turn#cancellation)

## Risks / Trade-offs

- 网关的可用模型和兼容程度存在差异 → 按接口类型发送基本消息请求，用模型 ID 和连接测试尽早暴露不兼容，并对错误做脱敏。
- PR 状态与采集范围可能暂时不完整 → 持久化采集进度和去重标识，图表明确展示数据覆盖。
- 摘要可能引用旧偏好 → 保存来源关系，修改记忆时失效相关摘要，并验证停用后不会从旧消息恢复。
- Claude Code 的权限配置会影响授权是否实际生效 → 用临时目录实测允许与拒绝写入，只有生效的授权配置通过首版验收。

## Migration Plan

在 Windows 用户本地数据目录执行数据库初始迁移，再启动采集和界面查询。后续安装包需验证升级能读取已有 SQLite 数据与凭据。卸载和重新安装的自用验收保留用户数据，并独立验证干净安装路径。
