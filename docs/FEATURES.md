# 云仪功能清单

本文按用户可感知的能力整理当前实现，作为[端到端测试计划](E2E-TEST-PLAN.md)的场景来源。能力的权威要求写在 `openspec/specs/`，实现入口在 `packages/core/src/yunyi_core/` 与 `apps/desktop/src/`。产品定位见[项目入口](../README.md)，分层边界见[架构文档](../ARCHITECTURE.md)。

清单只记录已经实现并在 Windows 上可运行的部分。行为要求与代码冲突时，以规格为准并记为缺陷。

## 1 对话与时间线

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 唯一连续对话 | 打开应用即接续原对话；新问题、追问与转题都在同一条时间线。 | `conversation.timeline`、`chat.send` |
| 分页回看 | 时间线按消息编号向前分页，返回 `older`/`newer`；定位旧问题时保持屏幕位置。 | `timeline(at=…)` |
| 流式回答 | 正文、表格行、步骤与采样点随模型输出陆续呈现；快照带问题编号与递增序号。 | `chat.stream` 事件 |
| 中断与重试 | 核心重启把「发送中」标为失败并保留可读片段；仅失败问题可 `chat.retry`，新回答挂在原问题旁。 | `chat.retry`、`message.detail.partial` |
| 转题与指代 | 结合问题用词、事项编号与界面引用定位事项；条件不足时不擅自缩小范围。 | `conversation.locate` |
| 澄清消息 | 指代无法唯一确定时先追问，澄清回答并入下一次提问。 | `message.detail.clarify` |
| 引用与来源 | 每条回答记录实际引用的历史消息编号，便于事后追溯。 | `message.detail.sources` |

## 2 上下文管理与压缩

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 窗口预算 | 按所选模型窗口分配输出（`max(4096, w/5)`）、工具（`w/10`）与输入；输入小于 8192 进入紧凑模式。 | [context_budget.py](../packages/core/src/yunyi_core/context_budget.py) |
| 装配顺序 | 系统指令 → 权威事项/提醒/启用偏好或基础记忆 → 滚动摘要 → 近期完整问答 → 检索命中的旧证据及问答配对。 | [conversation.py](../packages/core/src/yunyi_core/conversation.py) `_prepare` |
| 滚动摘要 | 把已完成的旧消息压成带来源编号的检查点；来源必须来自输入，父检查点依赖失效时不参与装配。 | [checkpoints.py](../packages/core/src/yunyi_core/checkpoints.py) |
| 证据优先裁剪 | 额度不足时先保留命中证据与问答配对，再保留最近两轮与最早记录，最后才放无关近期条目；逐条按 Token 计入。 | `history_sources` |
| 记忆失效过滤 | 已停用或被纠正的偏好不再作为历史证据；旧版无来源标记的回答按保守规则排除。 | [memory_context.py](../packages/core/src/yunyi_core/memory_context.py) |
| Token 计数 | 优先使用供应商计数接口；不支持时按 UTF-8 字节估算消息与工具定义。 | [agent/models.py](../packages/core/src/yunyi_core/agent/models.py) |
| 超预算处理 | 先尝试强制压缩；仍放不下时返回明确错误，不静默截断问题。 | `_prepare` 末尾 |
| 小窗口降级 | 紧凑模式只注册历史工具，工具定义额度降为 720。 | `ContextBudget.tool_definitions` |
| 面板焦点 | 界面焦点只在这一轮有效，随请求校验范围后作为结构化事实送入，不当作新指令。 | [panels.py](../packages/core/src/yunyi_core/panels.py) `validate_focus` |

## 3 记忆

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 显式保存 | 「请记住：…」直接保存偏好，来源指向首次原话；重复表达不新增记录。 | `service.explicit_preference`、`chat.remember` |
| 查看与纠正 | 列出记忆的适用范围、来源与状态；可改写、停用；旧规则进入 `retired_rule`。 | `memory.save`、`memories()` |
| 后台提炼 | 每批 8 条已完成问答提炼候选；只有可独立核实的表达偏好自动写入，其余等待确认。 | [memory_learning.py](../packages/core/src/yunyi_core/memory_learning.py) |
| 候选确认 | 候选以交互实例呈现，可接受、编辑或拒绝；决定带版本且只生效一次。 | `memory_candidate` 实例 |
| 相关选取 | 按类别、相关度与额度投影基础记忆；偏好来源随回答记录，失效后过滤依赖。 | `project_memory`、`memory_dependencies` |
| 记忆工具 | 模型可在对话中列出、修正、停用记忆。 | [agent/tools.py](../packages/core/src/yunyi_core/agent/tools.py) |

## 4 交互界面

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 交互实例 | 审批、授权、配置、决策、执行进度、任务总览、表格、图表、文件卡与记忆候选都挂在某条消息上，保存类型、承载、状态、版本与结果。 | [surfaces.py](../packages/core/src/yunyi_core/surfaces.py) |
| 动作判定 | 动作由核心按权威状态投影；界面只渲染并转发；版本不一致返回当前实例而不是报错。 | `surface.act` |
| 增量更新 | 实例变化按合并窗口通过 `surface.updated` 送达；整页读取仍是最终一致来源。 | `Surfaces._publish` |
| 承载策略 | 凭据输入、覆盖写与不可逆操作走弹窗；其余就地呈现；关闭不等于拒绝。 | [surface_policy.py](../packages/core/src/yunyi_core/surface_policy.py) |
| 回答组件 | 比较表、步骤、曲线、分类柱状图、直线运动实验与组合面板按类型查表渲染；坏组件只丢自己。 | [components.py](../packages/core/src/yunyi_core/components.py) |
| 组合面板 | 十六类节点、有界输入、纯函数派生值与受限表达式；本地求值，无副作用。 | [panels.py](../packages/core/src/yunyi_core/panels.py) |
| 阅读节奏 | 桌面按阅读节奏揭示正文与已就绪组件；重连由时间线补回当前快照。 | [StreamingReply.tsx](../apps/desktop/src/StreamingReply.tsx) |

## 5 权限与本地执行

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 全局执行授权 | 四项能力（本地文件、PowerShell、GitHub、Claude Code 委托）带版本与修订号；授权范围变化需重新确认。 | [execution_trust.py](../packages/core/src/yunyi_core/execution_trust.py) |
| 执行关口 | 文件、终端、GitHub 与委托在真正动作前检查授权；首次缺少授权时保存会话并暂停，授予后继续。 | [agent/trust.py](../packages/core/src/yunyi_core/agent/trust.py) |
| 具体决策 | 覆盖写、移入回收站等需要独立确认；全局授权不能代替具体决策。 | `decision` 实例 |
| 预算 | 单次本地任务限制模型请求与成功工具调用次数；达到上限停止并询问是否委托。 | `REQUEST_LIMIT`、`TOOL_LIMIT` |
| 取消与急停 | 可取消在途任务；托盘急停撤回全部授权并停止在途操作。 | `agent.cancel`、`trust.emergency_stop` |
| 审计 | 授权、开始、停止、完成与配置变更都留痕。 | `execution_audit`、`config_change` |
| 公开网络访问 | 在对话里搜索关键词、读取指定网址，或继续打开上一轮的搜索结果，并附实际来源。 | [网页工具](../packages/core/src/yunyi_core/agent/web.py) |

## 6 主动感知

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 关注 PR | 只读采集指定仓库；首次建立基线，此后按分钟轮询增量。 | [followup.py](../packages/core/src/yunyi_core/followup.py) |
| 提醒与反馈 | 需要用户处理时登记录音并提醒；「有用」「无需提醒」可追溯。 | `reminder.feedback` |
| 采集受授权 | 无 GitHub 执行授权时暂停轮询，撤权在请求之间生效。 | `PollPaused` |
| 本地统计 | 按本地日期统计待处理 PR，回答附同日明细与覆盖范围。 | `daily`、`daily_pr_counts` |

## 7 Claude Code 委托

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| ACP 委托 | 核心以 ACP v1 客户端启动本地适配器，转发目标与上下文，在原对话展示进度与结果。 | [delegation.py](../packages/core/src/yunyi_core/delegation.py) |
| 门槛与权限 | 启动经过全局授权关口；执行器原生权限选项转交用户决定。 | `task.confirm`、`task.permission` |
| 取消与中断 | 可取消；连接中断保留已知进展，终态写入委托记录。 | `task.cancel`、`interrupt_delegations` |

## 8 配置与凭据

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 声明式配置项 | 本地工作目录、GitHub 仓库、GitHub 只读凭据、ACP 适配器；影响面决定确认强度。 | [config.py](../packages/core/src/yunyi_core/config.py) |
| 统一写入 | 所有写入经 `config.set` 校验、留痕、可撤销；非法值保留旧配置。 | `config.list`、`config.undo`、`config.history` |
| 凭据隔离 | 凭据只经安全输入通道提交，值不进入工具参数、实例记录、对话或模型上下文。 | `via="secret"` |
| 对话内配置 | 其余配置在对话中就地发起，需要决定时呈现实例；常驻设置只剩模型与外观。 | `request_config`、`configure_item` |
| 供应商 | 增删改查、测试连接、选择默认模型，每个模型独立上下文窗口。 | `provider.*` |

## 9 桌面运行时

| 能力 | 行为 | 入口 |
| --- | --- | --- |
| 宿主与托盘 | 单实例、关闭驻留、托盘重开与退出、系统通知点击回到原对话。 | [main.rs](../apps/desktop/src-tauri/src/main.rs) |
| 启动快照 | 先显示最多 8 条已完成消息，再按消息编号对齐数据库时间线。 | [startup.rs](../apps/desktop/src-tauri/src/startup.rs) |
| 故障可见 | 核心退出广播 `core-offline`，界面可重连；请求按 `id` 配对并限时。 | [bridge.rs](../apps/desktop/src-tauri/src/bridge.rs) |
| 面板与组件 | 本地运行时、节点登记表、焦点与图表交互；按类型分派、按修订合并。 | [panel/](../apps/desktop/src/panel/) |
| 打包 | PyInstaller 打包核心，NSIS 生成安装包，托盘与通知随安装版生效。 | `scripts/prepare-desktop.py`、`npm run bundle` |

## 10 横向支撑

| 机制 | 现状 |
| --- | --- |
| 协议 v1 | 一份 JSON Schema 定义请求、应答、事件与组件/面板结构；两侧各自校验并共用样例。 |
| 组件与面板登记表 | 协议中的组件与面板节点段由 Python 登记表生成，同步脚本写回，测试双向比对。 |
| 规格 | `openspec/specs/` 下 12 个能力规格；进行中的变更放在 `openspec/changes/`。 |
| 测试 | pytest 覆盖核心业务与协议；Vitest 覆盖界面渲染；`scripts/verify-*` 覆盖桌面与安装包路径。 |

## 已知缺口

以下能力尚未实现或尚无自动化验收，测试计划中按「未执行」记录原因。

- 其他感知数据源（邮件、日历、设备事件）与面板动作尚未接入。
- 服务端、多端同步与移动端入口安排在后续版本。
- 真实问答供应商已由 L1R 场景自动验收（见[测试计划](E2E-TEST-PLAN.md#4-场景矩阵)）；真实 Claude Code 适配器与真实 GitHub 仓库仍需凭据，只做发布前人工验收。
- 桌面界面的托盘自动化依赖 `pywinauto`，当前虚拟环境未安装，托盘退出与运动课堂两项验收无法自动执行。
- 安装版已更新到 `%LOCALAPPDATA%\Programs\云仪`，宿主沿用 21:52 构建的安装包，伴随核心换成当前构建；本机 Rust GNU 工具链缺少 `dlltool` 与 `libgcc`，安装包本身尚未重建，重新运行旧安装器会把核心退回旧版本。

端到端场景与执行结果见[端到端测试计划](E2E-TEST-PLAN.md)。L1 场景由 `pytest packages/core/tests/e2e` 自动执行，L1R 由 `.venv/Scripts/python scripts/verify-real-e2e.py` 与 `node scripts/verify-desktop-ui.cjs real` 执行，桌面场景由 `node scripts/verify-desktop-ui.cjs <场景>` 驱动。
