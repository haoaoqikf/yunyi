# 云仪架构

云仪首版以单台 Windows 设备验证一个智能中枢、主动智能与生成式 UI 两大产品引擎、Client / Server / Worker 三类角色。桌面负责交互和渲染，独立核心维护全局业务状态，执行节点承载本机工具与进程。项目采用 Monorepo，应用、核心和跨语言协议可以在同一提交中演进。产品定位与启动方式见 [README](README.md)，产品演进方向见[长期规划](docs/PLANS.md)。

## 设计目标

- 由独立 Server 统一管理业务状态、授权和数据写入，客户端关闭或退出不终止 Server 与 Worker。
- 让界面通过结构化消息呈现业务状态，并在核心启动、断开或重连时恢复对话。
- 用共享契约约束跨进程通信，使业务核心与桌面框架独立演进。

## 分层架构

```mermaid
flowchart TD
    UI["共享呈现层 · React / TypeScript"] -->|桌面适配| Host["宿主层 · Tauri / Rust"]
    UI -->|浏览器适配 · 同源 HTTP/WS| Web["本机 Web 会话网关"]
    UI -->|Android 原生适配 · HTTPS / WSS| LAN["已配对的局域网连接"]
    LAN --> Core
    Web --> Core
    Host -->|本机适配器 · HTTP / WebSocket| Core["Server · Python / FastAPI"]
    Core --> Resources["SQLite / Windows 凭据 / 模型 / 主动智能"]
    Core <-->|注册、心跳、任务回执| Worker["Worker · 文件 / 终端 / ACP / 设备"]
```

依赖从上层指向下层。应答和事件沿既有通道送回界面。共享协议定义消息契约，供两端校验。

### 仓库目录

| 层或契约 | 入口 | 职责 |
| --- | --- | --- |
| 呈现层 | [apps/desktop/src/](apps/desktop/src/) | 展示时间线、回复组件和交互实例，管理草稿、滚动位置及面板局部状态。实现约定见[前端规范](docs/FRONTEND.md)。 |
| 宿主层 | [apps/desktop/src-tauri/](apps/desktop/src-tauri/) | 管理窗口、托盘、系统通知及客户端通信适配器，原消息经本机网络网关传输。 |
| 移动宿主 | [apps/android/](apps/android/) | 管理设备配对、证书校验和原生通信。手机只作为客户端。 |
| 核心服务层 | [packages/core/](packages/core/) | 管理采集、事项、对话、记忆、执行调度与授权。独占业务 SQLite，外部调用在数据库事务之外执行。 |
| 资源层 | 由核心适配 | SQLite 存放业务数据，Windows 凭据管理器保存密钥。Worker 执行已有文件、终端、后台脚本进程、ACP 进程及设备操作。 |
| 共享契约 | [packages/protocol/](packages/protocol/) | 维护请求、响应和事件的 JSON Schema 及共用样例。 |

## 运行边界

### 连接、授权与恢复

- 可信桌面或 CLI 可启动本机 Server 与 Worker。Worker 出站登记、心跳并领取任务。Server 按请求 ID 持久去重，节点失联时将已派发的任务标记为待核实，防止重复执行。
- 桌面经本机认证 HTTP/WS 连接。本机 Web 用短时单次码换取同源会话，浏览器无内部令牌和角色管理权。Server 重启后需重新打开网页。Android 经用户启用的局域网入口配对，设备授权可以独立撤销。
- [RPC 分类](packages/core/src/yunyi_core/rpc_policy.py)统一识别只读与控制请求。繁忙时停止和取消仍可调度。各端入口分别限制可调用的方法，业务操作仍由核心验证授权、动作和版本。
- 启动快照只用于先显示近期消息。重连时回放事件，超出回放窗口则读取权威时间线。工作区按持久编号恢复，导航代次和数据版本分别防止过期结果抢占界面和覆盖数据。参见[运行规格](openspec/specs/desktop-runtime/spec.md)和[工作区导航](openspec/specs/workspace-navigation/spec.md)。

### 核心与执行

- [服务入口](packages/core/src/yunyi_core/service.py)协调请求和运行生命周期，[工作区内容](packages/core/src/yunyi_core/workspace_content.py)负责内容查询和定位。[会话](packages/core/src/yunyi_core/conversation.py)与[时间线投影](packages/core/src/yunyi_core/timeline.py)、[会话上下文](packages/core/src/yunyi_core/conversation_context.py)分开。写事务由拥有数据的服务控制。
- [Agent 运行时](packages/core/src/yunyi_core/agent/runtime.py)使用 Pydantic AI 管理调用、工具循环、暂停与恢复。[构造入口](packages/core/src/yunyi_core/agent/agent_factory.py)装配模型、提示与当轮工具。按[模型窗口](openspec/specs/model-providers/spec.md)核算输入，触限时保留已交付块，避免重复执行。结果约束由[输出校验](packages/core/src/yunyi_core/agent/output_validation.py)处理。
- [本地执行](openspec/specs/local-execution/spec.md)在工具边界绑定任务目录并核对只读约束。公开网页与本地目标独立处理，[联网取证](openspec/specs/web-access/spec.md)共用有界调度。下载和导出由核心决定交付路径。外部发送、扣款等[高影响动作](openspec/specs/high-impact-confirmation/spec.md)需要独立的可信确认。

### ACP 本地执行委托

用户在委托卡上选择执行器和可选默认值，也可通过输入修改、查询和清除默认；点名 Claude Code 或 Codex 优先，已准备的任务记录本次执行器。核心先发现本地适配器，只有用户选择安装后才用固定的官方 ACP 发行包。确认工作目录和执行授权后通过 ACP v1 开始委托；执行器独立管理认证和工具权限，云仪在原对话转交权限选项、进度和结果。[执行委托规格](openspec/specs/acp-delegation/spec.md)

### 内容与呈现

- 模型声明语义关系和本轮图块引用，核心校验数据、节点及受限表达式，按回答标识投影流式与最终内容。前端按[回答构图](openspec/specs/answer-composition/spec.md)计算布局，局部筛选和重排复用已交付内容。只渲染当前展示协议，历史内容保留可读正文、有效资源引用和必要提示。
- [对话资源](openspec/specs/conversation-resources/spec.md)以稳定标识和递增版本登记，消息只携带元数据引用，正文经受限通道按 4 MB 分块读取。[数据工作台](openspec/specs/data-workspace/spec.md)复用任务、不可变快照和证据定位。同一版本的指标、表格、图和导出共享计算结果。

## 演进与当前范围

- 新增跨层能力时先更新共享契约和共用样例，再同步两端实现。统一回复面板与其节点的协议定义由核心登记表经[同步脚本](scripts/sync-protocol-schema.py)生成。
- 主动感知通过仓库外任务实现。核心管理任务登记、到期唤醒、执行授权、运行记录和投递。任务脚本自行选择授权数据源与变化条件，保存各自的检查点。观察脚本提交结构化事件，核心统一记录、归并与投递；具体任务与阈值保存在用户数据目录。当前行为见 [OpenSpec 主规格](openspec/specs/)，后续方向见[长期规划](docs/PLANS.md)。
- 当前部署以一台 Windows 电脑为中心。Web 和 Android 复用同一业务核心，执行节点、资源与本机路径仍留在电脑。验证范围见[测试说明](tests/desktop/README.md)。

## 后台任务脚本契约

- 自定义 AI 任务声明 report / observation / reminder / custom 契约并提交无敏感信息成功样例；核心登记与执行共享结果校验器。周期报告使用 `kind=report,text,source`，Server 按实际调度时刻生成去重标识并按原投递策略交付，不由脚本指定目标。
- 原运行记录区分解码、JSON、协议、执行和投递失败，列表提供最近诊断；不保存未通过校验的原始输出。只有明确未启动的动作尝试有限重试，任意已执行脚本不重放。
- 独立修复线程持久化故障类型、版本和回执，向当前模型仅发送固定诊断类别及已验证候选适配器。不发送任务脚本、事实、路径及凭据。模型只能选择核心预注册的纯结果适配器或待人工检查；安装时核对任务版本、脚本摘要、权限及启用状态，保留原脚本和计划，不补跑已失败槽。第一版修复明确报告结构及合法观察事件缺版本；其他语义、API 或脚本逻辑故障待检查，不启动模型生成的任意脚本。

- 对话使用 `configure_background_task` 一次提交名称、脚本内容或受支持的只读参数、计划与投递方式。核心决定 `tasks/<任务 ID>/` 下的内容寻址 `.ps1` 版本，在同一数据库事务登记任务和原问题的结果。同一问题重试不重复提交；显式编辑传已有任务与当前版本，原任务数据保留。脚本语法检查通过后才启用；运行前核对文件摘要。
- 内置只读物理内存监控新建时若未指定频率，核心默认每 60 秒检查，并在登记后立即试采一次；明确计划沿用原参数，错误计划由模型在落盘前纠正。实际计划随登记结果返回。采样参数写入该任务的独立脚本，使用正常调度、校验与投递链路。任意 PowerShell 脚本只按已登记的计划运行，无隐含首跑。界面分别显示登记与首采状态，不把未确认的样本当成成功。
- 使用 UTF-8 在标准输出写入一个 JSON 对象。旧任务继续使用 `silent`、`conversation`、`notification` 或 `failed`。旧投递附 `text`、`source` 和稳定的 `key`。
- 观察任务使用 [v1 JSON 契约](packages/protocol/schemas/observation-event-v1.json)（`kind=event`、`version=1`）。示例是协议数据，实际采样与规则保存在对应任务目录：
  ```json
  {"kind":"event","version":1,"id":"episode17-open","source":"local-windows","subject":"memory","type":"alert","time":"2026-12-04T05:00:00Z","facts":{"usage_percent":91,"threshold_percent":85}}
  ```
  `type` 是 `alert` 或 `recovered`。时间包含时区，`facts` 为简短的标量键值。无变化用 `silent`，失败用 `failed`。同一事件重试沿用 ID；一次异常到恢复对应同一来源和对象。
- 核心按任务、来源和事件 ID 去重；按来源和对象识别首次异常、持续异常和恢复，并拒绝较旧的状态覆盖。投递设置在任务登记时确定：`notification` 首次异常发系统通知，恢复只进时间线；`conversation` 仅写对话；`silent` 只留记录。任务详情包含最近事件。Windows 休眠或云仪退出时不采样；独立上报入口留到确需外部调度时再接入。
- 私有来源凭据通过任务专用的安全表单提交，脚本通过 `YUNYI_TASK_SECRET` 读取。各类来源的权限和字段由脚本约定。
- 同时最多运行两个任务。每条任务最多保留一项在途执行。每日任务只补发两小时内的最新一期，间隔任务恢复后执行一次。系统休眠或云仪退出期间等待核心恢复。

### 动态发现

[发现](openspec/specs/discovery/spec.md)在后台基于本地线索形成候选。公开查询经过本地敏感信息过滤和无工具模型复核，取证后区分正常空、拦截与失败。可信来源、时效、去重与排序由核心管理，迟到结果不能替换已展示内容。深入研究在消息与输入登记成功后处理对应变化。发现调度独立于用户明确登记的后台任务。

## 基础记忆

[用户指定与后台提炼](openspec/specs/conversation-memory/spec.md)共用 SQLite 记忆集合。生效集合最多 100 条，完整投影统一保守估算不超过 4,000 Token；每轮一次读取全部适用条目，不做按词选记忆。历史摘录仍独立按需检索。写入先合并重复、压缩可验证的包装文字，超限用当前模型决定淘汰编号；含用户指定条目。旧值和来源仍可追溯。单调数据库版本确保后台计划过期后不能写入，后台游标和变更同事务提交。
