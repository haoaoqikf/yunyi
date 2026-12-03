# 云仪端到端测试计划

本计划针对[功能清单](FEATURES.md)整理出的能力设计端到端验收，目标是回答一个问题：**用户从桌面入口完成一件事的完整路径是否成立**，包括失败、中断、撤权与重启这些容易只在真实链路里暴露的分支。

单元与集成测试已经覆盖大量业务规则；本计划不重复它们的粒度，只在真实进程、真实协议、真实 HTTP、真实文件系统与真实窗口之间验证装配结果。

## 1 目标与通过标准

1. 每条场景有编号、前置、动作、可观察的预期与执行入口；执行后记录通过、失败或未执行。
2. 失败必须能定位到具体环节：协议应答、事件流、数据库状态、文件副作用或界面 DOM。
3. 本轮结束时：自动化场景全部通过；不能执行的场景写明原因与影响；发现的缺陷修复并复跑。
4. 回归基线保持通过：`pytest packages/core/tests`、`npm test`、`openspec validate --all --strict`。

## 2 测试分层

| 层 | 入口 | 真实程度 | 覆盖 |
| --- | --- | --- | --- |
| L1 核心进程端到端 | `pytest packages/core/tests/e2e` | 真实 `python -m yunyi_core` 子进程 + 真实 SQLite + 真实 HTTP 假供应商（Pydantic AI 全链路）+ 真实 Windows 凭据 + 真实文件系统 | 对话、上下文、压缩、记忆、权限、实例、配置、重启 |
| L1R 真实供应商端到端 | `.venv/Scripts/python scripts/verify-real-e2e.py`、`node scripts/verify-desktop-ui.cjs real` | 日常安装的真实模型与凭据命名空间（只读复制配置）+ 真实网络 + 真实窗口 | 真实流式回答、组件、记忆、授权工具、旧事实召回、中断恢复、面板焦点、长历史、界面渲染 |
| L2 桌面界面端到端 | `node scripts/verify-*.cjs` + Playwright + WebView2 | 真实 `yunyi-e2e.exe` 宿主与窗口，核心为打包进程 | 启动快照、流式呈现、实例交互、弹窗、配置、四类视图、运动课堂 |
| L3 安装包端到端 | `scripts/verify-agent-installed.ps1` | NSIS 静默安装后再跑 L2 | 安装、卸载、托盘、伴随核心 |
| L4 真实外部服务 | `scripts/verify-acp.py`、真实 GitHub | 真实网络与凭据 | ACP 握手与任务、只读采集 |

L1 在隔离的临时数据目录中运行，不触碰日常数据；每个场景结束时删除本次写入的凭据条目并停止子进程。L1R 只读复制日常供应商行、默认模型与凭据命名空间，不读取密钥；临时目录结束后删除，但**绝不删除凭据条目**——它与日常安装共用命名空间。

## 3 环境与前置

- Windows x64、Python 3.12（`.venv`）、Node.js 22、仓库依赖已安装。
- L1 需要可写的 Windows 凭据管理器（`test_real_windows_vault_lifecycle` 已在用同一路径）。
- L1R 需要在日常安装里配置好默认模型；未配置时脚本直接报错退出，不会创建半成品数据。
- L2/L3 需要先构建：`npm run build`、`python scripts/prepare-desktop.py`、`npm run bundle`；窗口自动化另需安装了 `pywinauto` 的 Python。
- L4 需要 GitHub 只读令牌与 Claude Code 适配器；缺一即记为未执行。

## 4 场景矩阵

约定：状态为「通过」「失败」「未执行」。失败项在[缺陷记录](#6-缺陷记录)登记。

### 4.1 L1 对话与时间线

| 编号 | 前置 | 动作 | 预期 | 自动化 |
| --- | --- | --- | --- | --- |
| CHAT-01 | 全新数据目录 | 启动核心并读取状态 | 先收到 `ready` 事件；`status` 返回就绪；`timeline` 含空的消息、记忆、事项与任务集合 | `test_e2e_chat.py` |
| CHAT-02 | 已配置假供应商 | `chat.send` 提问 | 至少两个 `chat.stream` 快照，序号递增且问题编号一致；最终用户消息为「完成」，回答 `reply_to` 指向该问题，正文与快照一致且无残留片段 | `test_e2e_chat.py` |
| CHAT-03 | 假供应商返回含组件信封 | 提问 | 正文与组件同时落库；协议应答仍合法；组件类型与数量与模型输出一致 | `test_e2e_chat.py` |
| CHAT-04 | 假供应商返回 HTTP 500 | 提问后再重试 | 首次消息为「失败」且带可读错误；`chat.retry` 后同一问题旁出现完成回答，失败记录不残留为当前回答 | `test_e2e_chat.py` |
| CHAT-05 | 预置超过一页的消息 | 读取时间线与更早一页 | `older` 为真；`at` 返回严格更早的消息；两页编号不重叠且按升序排列 | `test_e2e_chat.py` |
| CHAT-06 | 已配置供应商 | 空问题、超长问题、未知方法 | 空与超长被拒绝且不落库；未知方法返回错误应答，进程继续服务后续请求 | `test_e2e_chat.py` |
| CHAT-07 | 已配置供应商 | 并发提交两个提问 | 两个问题各自得到回答，回答的 `reply_to` 不串号；进程不崩溃，顺序符合串行化 | `test_e2e_chat.py` |
| CHAT-08 | 假供应商延迟首包 | 流式进行中强杀核心再重启 | 重启后该问题为「失败」并提示可重试；已收到的片段保留在 `detail.partial`；重试成功 | `test_e2e_restart.py` |
| CHAT-09 | 假供应商支持 Anthropic Messages | 同一提问走 Anthropic 协议 | 流式事件、回答落库与 OpenAI 协议一致；计数请求不消耗生成步骤 | `test_e2e_chat.py` |

### 4.2 L1 上下文管理与压缩

| 编号 | 前置 | 动作 | 预期 | 自动化 |
| --- | --- | --- | --- | --- |
| CTX-01 | 预置长历史 + 小窗口模型 | 提问触发强制压缩 | 生成 `conversation_checkpoint`；来源编号全部来自本批输入；父检查点依赖失效时不装配 | `test_e2e_context.py` |
| CTX-02 | 早期含关键词的问答 + 近期无关消息 | 提问引用早期事实 | 假供应商收到的请求体包含早期原文；不包含已停用偏好所依赖的旧回答 | `test_e2e_context.py` |
| CTX-03 | 极小窗口 + 巨量历史与问题 | 提问 | 返回「超出模型窗口」错误；用户消息为「失败」，不产生半截回答 | `test_e2e_context.py` |
| CTX-04 | 小窗口模型 | 提问 | 请求体只带历史工具，文件与终端工具未注册；请求可在预算内完成 | `test_e2e_context.py` |
| CTX-05 | 合法与非法面板焦点 | 带焦点提问 | 合法焦点写入 `detail.focus` 并出现在模型请求中；非法焦点被静默丢弃且问题照常发送 | `test_e2e_context.py` |

### 4.3 L1 记忆

| 编号 | 前置 | 动作 | 预期 | 自动化 |
| --- | --- | --- | --- | --- |
| MEM-01 | 已配置供应商 | 发送「请记住：我偏好简短的周报」并重启 | 记录一条启用偏好，来源指向原话；时间线出现「已记住」；重启后仍可读到 | `test_e2e_memory.py` |
| MEM-02 | MEM-01 的偏好 | 纠正规则后停用 | 旧规则进入 `retired_rule`；列表只剩新规则；停用后不再作为上下文 | `test_e2e_memory.py` |
| MEM-03 | 8 条已完成问答 | 后台提炼返回候选后接受 | 出现记忆候选实例；接受后写入记忆并结束实例；重开仍可回看 | `test_e2e_memory.py` |
| MEM-04 | 多类别偏好 | 提问涉及某一类 | 记忆投影按类别与相关度取舍，不超预算 | 单元覆盖，L1 未执行 |

### 4.4 L1 权限、实例与配置

| 编号 | 前置 | 动作 | 预期 | 自动化 |
| --- | --- | --- | --- | --- |
| TRUST-01 | 工作目录已配置、尚未授权 | 让模型调用写文件 | 消息为「等待授权」；出现授权实例；文件未写入；授权后继续并写入 | `test_e2e_trust.py` |
| TRUST-02 | 已授权 | 撤回授权后再调用工具 | 后续执行被拦；在途任务停止；审计记录撤权 | `test_e2e_trust.py` |
| TRUST-03 | 已有审批实例 | 重复提交同一决定、提交过期版本 | 首次生效；再次为 `applied=false`；版本过期返回当前实例而不是报错 | `test_e2e_trust.py` |
| TRUST-04 | 有等待中的任务 | 托盘急停 | 授权清零、等待任务取消、实例结束；后续请求仍可服务 | `test_e2e_trust.py` |
| TRUST-05 | 模型请求凭据配置 | 经表单通道提交密钥 | 表单通道被拒；安全通道成功；密钥不进入消息、实例记录或模型请求 | `test_e2e_trust.py` |
| TRUST-06 | 已暂停在全局授权 | 强杀核心后重启再授权 | 消息仍为「等待授权」；授权卡保留同一实例；授权后继续执行并写入文件 | `test_e2e_trust.py` |
| CFG-01 | 全新数据目录 | 保存、选择、测试、删除供应商 | 每步返回一致状态；删除后默认模型被清空；密钥随供应商删除 | `test_e2e_config.py` |
| CFG-02 | 已有供应商 | 通过配置实例设置工作目录并撤销 | 值写入设置；出现配置变更记录；撤销恢复旧值 | `test_e2e_config.py` |

### 4.5 L2 桌面界面

| 编号 | 前置 | 动作 | 预期 | 入口 |
| --- | --- | --- | --- | --- |
| UI-01 | 已有历史消息 | 冷启动到可发送 | 先显示快照，随后对齐数据库时间线；可发送耗时在基线内 | `verify-desktop-startup.cjs` |
| UI-02 | 无 | 发送偏好两次后托盘退出重启 | 只保留一条偏好；来源定位首次原话 | `verify-memory-desktop.cjs`（需 `pywinauto`） |
| UI-03 | 无 | 触发写文件并授权/取消/撤权 | 授权卡就地出现；按钮生效；重开可回看但按钮失效 | `verify-agent-desktop.ps1` |
| UI-04 | 假供应商已配置 | 在对话内完成配置 | 设置页只剩模型与外观；配置结果另起可回看记录 | `verify-config.cjs` |
| UI-05 | 预置事项与文件 | 触发四类视图 | 任务总览、表格、图表、文件卡在同一条消息呈现；文件卡无操作 | `verify-views.cjs` |
| UI-06 | 预置待删文件 | 触发移入回收站 | 以弹窗独占呈现；关闭不拒绝；可再次打开 | `verify-modal.cjs` |
| UI-07 | 假供应商 | 发送演示提问 | 正文、表格与步骤随流呈现，最终与数据库一致 | `verify-stream-desktop.cjs` |
| UI-08 | 种子数据 | 打开运动课堂并追问 | 卡片可操作；追问使用原题参数 | `verify-motion-desktop.ps1` |

UI-04 至 UI-06 由 `node scripts/verify-desktop-ui.cjs <config|views|modal>` 一键准备隔离安装目录、假供应商与宿主，再运行对应断言脚本；UI-03 使用 `scripts/verify-agent-desktop.ps1`。两者都只启动专用 `yunyi-e2e.exe`，不触碰日常窗口。

### 4.6 L1R 真实供应商

| 编号 | 前置 | 动作 | 预期 | 入口 |
| --- | --- | --- | --- | --- |
| REAL-01 | 日常安装已配置默认模型 | 发送一句短问题 | 真实流式快照至少两帧、末帧与落库正文一致；消息完成且无残留片段 | `verify-real-e2e.py` `connect` |
| REAL-04 | 同上 | 要求比较表与两步选择 | 真实输出被解析为比较表与步骤；表格至少两列两行，类型在登记表内 | `verify-real-e2e.py` `components` |
| REAL-05 | 同上 | 显式记住偏好，带句号重复一次，重启后追问 | 只保留一条启用偏好；重启后回答体现该偏好 | `verify-real-e2e.py` `memory` |
| REAL-06 | 同上 + 工作目录与一份文件 | 要求读取文件 | 首次停在全局授权；授权后回答包含文件里的验收令牌 | `verify-real-e2e.py` `tool_trust` |
| REAL-07 | 预置旧事实与十余轮无关记录 | 提问旧事实 | 回答包含旧事实里的暗号 | `verify-real-e2e.py` `recall` |
| REAL-08 | 同上 | 流式中途强杀核心再重启并重试 | 消息为失败且保留片段；重试得到完整回答 | `verify-real-e2e.py` `interrupt` |
| REAL-09 | 同上 | 要求交互面板，再带调整后的焦点追问 | 真实输出包含面板；焦点写入用户消息，回答采用调整后的参数 | `verify-real-e2e.py` `panel_focus` |
| REAL-10 | 预置 30 条已完成问答 | 提问并检查窗口预算 | 1M 窗口不触发压缩；请求完成且回答非空 | `verify-real-e2e.py` `context_window` |
| REAL-11 | 隔离数据目录已复制真实配置 | 在真实窗口发送比较表问题并重开 | 表格渲染、正文非空；核心时间线已完成且组件已保存；重开后仍在 | `verify-desktop-ui.cjs real` |

### 4.7 L3/L4

| 编号 | 前置 | 动作 | 预期 | 入口 |
| --- | --- | --- | --- | --- |
| PKG-01 | 已构建安装包 | 静默安装、运行、卸载 | 安装目录含伴随核心；托盘可见；卸载后主程序移除 | `verify-agent-installed.ps1` |
| REAL-02 | Claude Code 适配器 | ACP 初始化与只读任务 | 握手成功，结果回到原对话 | `verify-acp.py` |
| REAL-03 | GitHub 只读令牌 | 关注 PR 并轮询 | 建立基线、采集增量、提醒可反馈 | 人工 |

## 5 缺陷分级

| 级别 | 定义 | 处理 |
| --- | --- | --- |
| P0 | 数据损坏、越权执行、密钥泄露、进程不可用 | 立即停止执行，修复后从受影响场景起重跑 |
| P1 | 主流程不可用或结果错误（回答丢失、授权不生效、压缩后丢证据） | 本轮修复并复跑相关场景 |
| P2 | 边界行为不一致、错误提示不可操作、界面状态残留 | 本轮修复；无法修复则记录影响 |
| P3 | 文案、可访问性、性能提示等非阻塞问题 | 记录并纳入后续任务 |

## 6 缺陷记录

| 编号 | 级别 | 场景 | 现象 | 修复 | 复跑 |
| --- | --- | --- | --- | --- | --- |
| DEF-01 | P1 | CTX-05、CHAT-08 | 流式片段每次都用整行 `detail` 覆盖用户消息，把本轮焦点一起清掉；失败与重试同样覆盖，重试后焦点丢失。 | [conversation.py](../packages/core/src/yunyi_core/conversation.py) 改为合并 `partial`；失败只更新 `error`/`partial`；重试保留焦点。 | 新增单测 `test_focus_survives_streaming_failure_and_retry`；CTX-05 通过。 |
| DEF-02 | P2 | UI-06 | 移入回收站的决策实例始终内嵌，`surface_policy` 的弹窗策略从未被调用，与「不可逆操作独占注意力」的规格不符。 | [runtime.py](../packages/core/src/yunyi_core/agent/runtime.py) 按 `surface_policy.approval` 选择决策实例承载。 | 单测断言决策实例 `container`；桌面 modal 验收通过。 |
| DEF-03 | P2 | UI-05 | 四类视图验收脚本未适配全局授权关口，文件卡读取元数据时被暂停，脚本等待到超时。 | [verify-views.cjs](../scripts/verify-views.cjs) 先完成全局授权再等待文件卡。 | 通过。 |
| DEF-04 | P2 | UI-03 | 授权验收脚本仍按已被取代的逐次审批卡编写，与「全局授权 + 执行进度」不一致。 | 按当前流程重写 [verify-surfaces.cjs](../scripts/verify-surfaces.cjs)。 | 通过。 |
| DEF-05 | P2 | UI-06 | 弹窗验收脚本按逐次审批编写，当前流程是「删除确认规则 + 决策弹窗」。 | 重写 [verify-modal.cjs](../scripts/verify-modal.cjs)。 | 通过。 |
| DEF-06 | P2 | UI-04 | 配置验收脚本期待凭据内嵌在消息里，实际按策略进入弹窗；设置页文案也已变化。 | 适配弹窗承载与当前设置页文案。 | 通过。 |
| DEF-07 | P3 | 基线 | Windows 上 `pytest` 默认临时目录残留 `pytest-current` 目录联接，会话结束清理时报 `PermissionError`：全部用例通过却返回 1。 | [pyproject.toml](../packages/core/pyproject.toml) 固定仓库内基目录。 | 311 项通过，退出码 0。 |
| DEF-08 | P3 | CHAT-09 | 假供应商把 Anthropic 的 `count_tokens` 当成生成请求，消耗脚本步骤，真实链路拿不到回答。 | [fake_provider.py](../packages/core/tests/fixtures/fake_provider.py) 单独处理计数请求，并支持按请求作答与流式延迟。 | Anthropic 场景通过。 |
| DEF-09 | P3 | UI-03 | 全局授权卡在继续执行时会被执行路径再写一次终态（`允许` 而不是 `已完成`），文案以结果为准，界面无差异。 | 未改：改动会同时影响委托路径，收益不足，留待统一。 | 记录为已知差异。 |
| DEF-10 | P2 | REAL-05 | 同一偏好带不带句末标点会被存成两条记录；后台提炼的重复判断也按原文精确比较。 | [memory_context.py](../packages/core/src/yunyi_core/memory_context.py) 提供忽略句末标点与空白的比较；`_save_memory` 命中已有记录时保留首次写法，[memory_learning.py](../packages/core/src/yunyi_core/memory_learning.py) 同步去重。 | 新增单测 `test_same_preference_with_trailing_punctuation_keeps_one_row`；REAL-05 通过。 |
| DEF-11 | P3 | REAL-10 | 真实链路出现过一次运行失败，消息只显示通用提示，原因只留在核心 stderr；本机随后四次复跑均通过，未能复现。 | [conversation.py](../packages/core/src/yunyi_core/conversation.py) 在兜底捕获处记录异常类型与堆栈；真实 E2E 把核心 stderr 随证据保存。 | 四次复跑通过；保留为待观察项，失败消息可原题重试。 |
| DEF-12 | P3 | REAL-11 | 新写的真实界面脚本先等发送按钮启用再填内容，而按钮在空输入时本来就是禁用的，导致自锁超时。 | 改为先填内容再等启用，并加入重连等待与失败截图。 | REAL-11 通过。 |

## 7 执行记录

**环境**：Windows x64，Python 3.12.10，Node.js 22.23.2，`.venv` 依赖已安装。执行日期 2026-12-02 至 2026-12-03。

**基线**

| 命令 | 结果 |
| --- | --- |
| `.venv/Scripts/python -m pytest packages/core/tests` | 312 通过，0 失败，371 秒，退出码 0 |
| `npm test` | 129 通过，0 失败，12 秒，退出码 0 |
| `openspec validate --all --strict` | 12 个能力规格通过 |

**L1 核心进程端到端**：25/25 通过。命令 `.venv/Scripts/python -m pytest packages/core/tests/e2e -q`。

| 分组 | 场景 | 结果 |
| --- | --- | --- |
| 对话 | CHAT-01 ~ CHAT-08，另含 Anthropic 协议链路 | 通过 |
| 上下文 | CTX-01、CTX-02、CTX-03、CTX-04、CTX-05 | 通过 |
| 记忆 | MEM-01、MEM-02、MEM-03 | 通过 |
| 权限与配置 | TRUST-01 ~ TRUST-06、CFG-01、CFG-02 | 通过 |

**L2 桌面界面**：5 个场景通过，均为真实 WebView2 窗口、真实宿主进程与隔离数据目录；宿主使用现有 `yunyi-e2e.exe`，伴随核心使用本轮重新打包的版本。

| 场景 | 入口 | 证据目录 |
| --- | --- | --- |
| UI-03 全局授权、取消与撤权 | `scripts/verify-agent-desktop.ps1` | `.tools/ui-agent-000702` |
| UI-04 对话内配置与设置页 | `node scripts/verify-desktop-ui.cjs config` | `.tools/ui-config-002526` |
| UI-05 四类视图 | `node scripts/verify-desktop-ui.cjs views` | `.tools/ui-views-000425` |
| UI-06 不可逆操作弹窗 | `node scripts/verify-desktop-ui.cjs modal` | `.tools/ui-modal-001537` |
| 授权卡与执行进度（合并自原 UI-03） | `node scripts/verify-desktop-ui.cjs surfaces` | `.tools/ui-surfaces-002052` |

**L1R 真实供应商**：8/8 通过，另加 1 个真实窗口场景。供应商为日常安装中的 OpenCode Go `deepseek-v4.1-flash`（窗口 1M），配置只读复制到隔离目录。命令 `.venv/Scripts/python scripts/verify-real-e2e.py`，证据在 `.tools/real-e2e-*`。

| 场景 | 耗时 | 输入/输出 Token | 结果 |
| --- | --- | --- | --- |
| REAL-01 连接与流式 | 12.36s | 3,193 / 5 | 通过 |
| REAL-04 比较表与步骤 | 23.27s | 3,227 / 914 | 通过 |
| REAL-05 记忆、去重与重启 | 21.89s | 3,220 / 189 | 通过 |
| REAL-06 文件读取与全局授权 | 18.30s | 15,691 / 262 | 通过（3 次请求） |
| REAL-07 旧事实召回 | 13.72s | 3,470 / 214 | 通过 |
| REAL-08 中断恢复与重试 | 34.62s | 3,204 / 737 | 通过 |
| REAL-09 真实面板与焦点 | 25.91s | 6,752 / 1,321 | 通过 |
| REAL-10 长历史与窗口预算 | 14.33s | 4,226 / 188 | 通过 |
| REAL-11 真实窗口渲染 | — | 约 3,000 / 200 | 通过（`.tools/ui-real-013655`） |

真实调用合计约 4.6 万输入 Token（不含调试期间的重复运行）。REAL-08 的用量只统计重试后的一次请求。

**安装版更新**：已在这台电脑上更新为当前版本（安装器未重建，见限制）。

| 项目 | 结果 |
| --- | --- |
| 安装位置 | `%LOCALAPPDATA%\Programs\云仪`，快捷方式与卸载项均指向该目录 |
| 宿主与前端 | 21:52 构建的 `云仪_0.1.0_x64-setup.exe` 静默安装 |
| 伴随核心 | 替换为 2026-12-03 01:27 构建（含本轮焦点、弹窗承载、记忆去重与失败日志修复） |
| 启动验证 | 安装版启动后加载日常数据（21 条消息），进程树为 `yunyi.exe → core\yunyi-core.exe`，窗口可交互 |
| 核心冒烟 | 用隔离数据目录直接驱动已安装核心：`status` 就绪；两次「请记住：安装验证偏好」只保留一条且来源指向首次原话，证明新核心生效 |
| 清理 | 旧安装目录 `.tools\installed-c07cc04` 已删除；日常数据目录与兼容备份保留 |
| 限制 | NSIS 安装器本身未重建（本机 Rust GNU 工具链缺 `dlltool`/`libgcc`），因此是「旧安装器 + 新核心」；重新运行旧安装器会把核心退回旧版本，卸载流程未复验 |

**未执行**

| 场景 | 原因 | 影响 |
| --- | --- | --- |
| UI-01 启动快照与冷启动耗时 | 需要安装版或完整宿主，本机 Rust GNU 工具链缺 `dlltool`/`libgcc`，`tauri build` 失败；未重建安装包。 | 启动快照与托盘重开路径本轮没有新证据，沿用历史验收。 |
| UI-02 记忆偏好与托盘重启 | 托盘自动化需要 `pywinauto`，当前虚拟环境未安装。 | 记忆去重与来源定位由 L1 MEM-01/02 与 Vitest 覆盖，托盘退出路径未验证。 |
| UI-07 流式演示 | 脚本面向真实供应商的演示提问，假供应商没有对应脚本。 | 流式呈现由 CHAT-02、Vitest 与历史验收覆盖。 |
| UI-08 运动课堂 | 需要托盘与种子数据脚本，依赖 `pywinauto`。 | 运动组件由核心与界面单测覆盖。 |
| PKG-01 安装包 | 同 UI-01，未重新构建 NSIS；本轮用已有安装器安装并替换核心，卸载未复验。 | 安装目录、快捷方式、启动与核心冒烟已通过；安装器与卸载路径仍待重建后复验。 |
| REAL-02 ACP 委托 | 需要 Claude Code 适配器与认证。 | 真实 ACP 留待发布前人工验收。 |
| REAL-03 GitHub 采集 | 需要 GitHub 只读令牌与真实仓库。 | 只读采集留待发布前人工验收。 |

**复跑方式**

```powershell
.venv/Scripts/python -m pytest packages/core/tests
npm test
node scripts/verify-desktop-ui.cjs views
.venv/Scripts/python scripts/verify-real-e2e.py
node scripts/verify-desktop-ui.cjs real
```

## 8 风险与限制

- 假供应商只验证结构与链路；真实供应商场景验证真实兼容性，但仍不评估回答质量，质量评估需要固定回放样例。
- L1 使用真实 Windows 凭据管理器写入临时命名空间，异常中断可能残留条目，需要按数据库中的命名空间清理。
- L1R 与日常安装共用凭据命名空间：清理流程绝不能删除这些条目，脚本只在场景结束后删除临时数据目录。
- 真实调用的耗时与费用随供应商波动；`interrupt` 与 `context_window` 依赖模型真实输出长度，失败时先区分产品缺陷与模型行为。
- 界面自动化依赖 WebView2 调试端口与 `pywinauto`；缺失时相应用例记为未执行，不记为通过。
- 事件顺序与时间相关，L1 一律等待业务状态而不是固定睡眠；超时即失败并保留日志与核心 stderr。

## 9 能力自述与目录配置续跑

- 行为契约见[本地执行规格](../openspec/specs/local-execution/spec.md)。配置步骤和续跑均沿用现有交互协议。
- 能力问答回放保留旧的文件和终端错误自述，验证当前状态优先，以及纯询问零模型请求、零配置卡。进程级用例覆盖紧凑模式、授权变化、无效目录、取消、撤权和重复提交。
- Windows PowerShell 用例通过 `start_command` 启动，等待终态后通过 `check_command` 取回结果，并核对隔离目录中的目标文件。文件写入用例也检查授权前无副作用。
- `.venv/Scripts/python scripts/verify-real-e2e.py --only workspace_continuation` 使用日常模型的只读配置和隔离数据库，能力概览与实际写入通过。2026-12-03 实测 25.39 秒，5 次模型请求，输入 24,764 Token，输出 381 Token。证据目录为 `.tools/real-e2e-20261203-111132`。
- Claude Code 的审批、进度和取消使用真实子进程及 ACP 替身验证。实际 Claude Code 认证与任务继续沿用 REAL-02 发布前验收。
- Python 核心回归分批运行，287 项单元与集成用例和 33 项进程级用例均通过。桌面 Vitest 复跑通过 129 项，`npm run build` 通过。首次并行运行时图表用例超时，复跑未重现。
- PyInstaller 构建 Windows 伴随核心成功。打包后的核心在隔离数据目录发出就绪事件，未配置问答模型时也能回答「你能干什么」。
- 2026-12-03 已将 `f80129c` 的伴随核心更新到日常安装位置。桌面快捷方式继续指向现有宿主，应用重启后窗口有响应，伴随核心以原数据目录运行，新安装核心在隔离目录通过能力问答冒烟检查。旧核心目录 `core.previous-f80129c` 的递归删除被工具策略拦截，暂留在安装目录。

## 10 上下文能力问答与真实桌面执行

- 能力询问统一经过模型问答。运行时提供当前能力事实，只为明确识别的纯能力询问注册历史检索工具。通用确认工具拒绝代替执行授权。
- `node scripts/verify-desktop-ui.cjs real-execution` 在打包的 Windows 测试宿主与伴随核心上使用真实模型。独立目录预置旧错误自述，桌面上验证普通问答、流式预览、追问、话题相关的能力问答、配置续跑、拒绝和批准授权、文件读取及编辑、PowerShell、撤权和进程重启。
- 首次核心全量回归 319 项通过，1 项误将提示词中的工具名称当成已注册工具。修正为检查实际工具定义后，最终相关回归 24 项通过。桌面 Vitest 129 项通过，前端及 Windows 伴随核心均完成构建。
- 实测发现撤权后真实模型可能误用通用确认卡，或将撤权理解为后续任务也不得申请授权。前者由工具关口拦截并引导模型调用实际工具。验证撤权后的新任务时明确要求应用发起授权，重启后通过授权状态卡核对持久化结果。
- 2026-12-03 完整桌面验收通过，证据目录为 `.tools/ui-real-execution-1796269811768`。PowerShell 实际输出 `133` 并落盘。配置卡重复提交和旧审批修订均被拒绝，操作后的文件与撤权状态在重启后保留。
- 已将 `f58fbb1` 的伴随核心部署到日常安装。安装核心与端到端验收的可执行文件哈希一致，原桌面快捷方式、数据库和 Windows 凭据继续使用。重启后窗口响应、核心连接及时间线快照更新均已验证。两个退役核心目录已移入系统回收站。
