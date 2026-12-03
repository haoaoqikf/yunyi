# yunyi 架构

yunyi 采集用户授权的数据，判断哪些变化值得关注，并通过桌面应用呈现事项、提醒和回答。产品定位见[项目入口](README.md)，阶段范围与评估指标见[实施计划](docs/PLANS.md)。

仓库采用 Monorepo，将应用、可复用的助理核心和共享协议放在同一个 Git 仓库。影响多个模块的协议变更可以与两端的实现和测试一起审查。首版交付 Windows 单机应用，桌面界面、后台程序和数据库都在本机运行。

## 分层架构

下图按运行时依赖分层，不按目录分层：上层只能通过固定通道调用下层，下层不反向依赖上层。分层只有四层，因为只有这四个位置承担不同的时间尺度与失效方式：界面随交互重建、宿主随进程存活、核心随数据演进、资源由系统提供。共享协议是界面与核心之间的消息契约，画在它实际起作用的位置，即宿主与核心的交界，不单独算一层；测试、协议同步与验收脚本贯穿各层，因此单独成组，与运行时没有调用关系。

图中只画已经实现并在 Windows 上可运行的部分。服务端、移动端与尚未接入的数据源不在图内，见[尚未实现](#尚未实现)。

```mermaid
flowchart TB
  classDef card fill:#edf2f8,stroke:#c3cedd,stroke-width:1px,color:#1f2937
  classDef contractCard fill:#f7f4fd,stroke:#c3b6e4,stroke-width:1px,color:#1f2937
  classDef resource fill:#faf8f2,stroke:#dfd3b8,stroke-width:1px,color:#1f2937
  classDef support fill:#f5f7f6,stroke:#c6cfcb,stroke-width:1px,stroke-dasharray:6 4,color:#1f2937

  subgraph L1["L1 呈现层 · React 19 / TypeScript / Vite —— 同一段连续对话的交互与呈现"]
    subgraph L1b["本地运行时与适配"]
      A4["面板本地运行时<br/>panel/*<br/>状态求值 · 节点登记表 · 焦点"]
      A5["常驻配置界面<br/>Preferences · Settings<br/>模型供应商 · 外观"]
      A6["传输适配<br/>client.ts<br/>invoke 封装 · 信封校验"]
    end
    subgraph L1a["对话呈现"]
      A1["会话壳与时间线<br/>App.tsx<br/>分页 · 事件合流 · 草稿"]
      A2["流式回答与组件视图<br/>StreamingReply · ReplyCard<br/>快照揭示 · 组件登记表"]
      A3["交互实例承载<br/>SurfaceHost · ModalHost<br/>按类型分派 · 按修订合并"]
    end
  end

  subgraph L2["L2 宿主层 · Tauri 2 / Rust —— 窗口、系统集成与核心进程生命周期"]
    subgraph L2b["进程与快照"]
      B3["核心进程桥<br/>bridge.rs<br/>拉起伴随进程 · 请求配对 · 限时"]
      B4["启动快照<br/>startup.rs<br/>至多 8 条 · 库标识校验"]
    end
    subgraph L2a["窗口与通知"]
      B1["窗口与托盘<br/>main.rs<br/>单实例 · 关闭驻留 · 托盘菜单"]
      B2["通知与急停<br/>Windows Toast · 托盘撤权<br/>点击通知回到原对话"]
    end
  end

  subgraph CB["契约边界 · 共享协议 v1 · packages/protocol"]
    subgraph CBg["同一份 Schema · 两侧各自校验"]
      C1["权威结构<br/>schemas/v1.json<br/>request · response · event"]
      C2["共用样例<br/>fixtures/v1.json<br/>两端同一套用例"]
      C3["校验分工<br/>核心 jsonschema · 界面 Ajv<br/>宿主核对 version 与 kind"]
    end
  end

  subgraph L3["L3 核心服务层 · Python 3.12 / Pydantic AI / SQLAlchemy —— 助理逻辑与数据库的唯一写入方"]
    subgraph L3c["治理与产出"]
      D8["动态交互<br/>surfaces · surface_policy<br/>实例与修订 · 承载策略"]
      D9["权限治理<br/>execution_trust · agent/trust<br/>能力 · 审计 · 执行关口"]
      D10["回答产出<br/>replies · streaming_reply<br/>components · panels"]
      D11["配置与凭据<br/>config · providers<br/>单一入口 · 可撤销"]
    end
    subgraph L3b["执行与感知"]
      D5["Agent 执行<br/>agent/runtime · models · tools<br/>工具循环 · 审批 · 预算"]
      D6["任务委托<br/>delegation · process_tree<br/>ACP 客户端 · 取消"]
      D7["主动感知<br/>followup<br/>PR 轮询 · 提醒"]
    end
    subgraph L3a["编排与对话"]
      D1["服务装配与分发<br/>service.py · __main__.py<br/>方法表 · 并发池"]
      D2["对话管理<br/>conversation.py<br/>发送 · 重试 · 恢复"]
      D3["上下文管理<br/>context_budget · checkpoints<br/>预算 · 摘要 · 召回"]
      D4["记忆管理<br/>memory_context · memory_learning<br/>选取 · 提炼 · 确认"]
    end
  end

  subgraph L4["L4 资源层 · 本机进程与外部服务 —— 核心在事务外调用的实际资源"]
    subgraph L4b["外部与子进程"]
      E4["模型服务<br/>Anthropic · OpenAI 兼容<br/>可自定义接入地址"]
      E5["GitHub REST<br/>只读 PR 采集"]
      E6["Claude Code 适配器<br/>ACP v1 · Job Object"]
    end
    subgraph L4a["本机资源"]
      E1["本地数据库<br/>SQLite + Alembic<br/>核心独占写入"]
      E2["凭据管理器<br/>keyring<br/>命名空间随库"]
      E3["文件与 PowerShell<br/>Harness · Send2Trash<br/>限定工作目录"]
    end
  end

  subgraph X["横向支撑 · 贯穿各层，不参与运行时调用"]
    F1["测试<br/>pytest · Vitest · Rust e2e"]
    F2["协议同步<br/>sync-protocol-schema.py"]
    F3["工程验收<br/>verify-* · seed-* · 假供应商"]
    F4["构件与规格<br/>prepare-desktop.py · docs · openspec"]
  end

  L1 -->|"Tauri 命令 ↔ core-event 事件"| L2
  L2 -->|"stdin 请求 · stdout 应答与事件"| CB
  CB -->|"request / response / event"| L3
  L3 -->|"SQLite · HTTP · 子进程（事务外）"| L4
  L3 -.->|"测试 · 协议同步 · 验收"| X

  class A1,A2,A3,A4,A5,A6,B1,B2,B3,B4,D1,D2,D3,D4,D5,D6,D7,D8,D9,D10,D11 card
  class C1,C2,C3 contractCard
  class E1,E2,E3,E4,E5,E6 resource
  class F1,F2,F3,F4 support
  style L1 fill:#f7f9fc,stroke:#d5dce7,stroke-width:1.5px
  style L1a fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L1b fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L2 fill:#f7f9fc,stroke:#d5dce7,stroke-width:1.5px
  style L2a fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L2b fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style CB fill:#faf8fe,stroke:#b7aadb,stroke-width:1.5px,stroke-dasharray:6 4
  style CBg fill:#ffffff,stroke:#e2d9f5,stroke-dasharray:3 3
  style L3 fill:#f7f9fc,stroke:#d5dce7,stroke-width:1.5px
  style L3a fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L3b fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L3c fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L4 fill:#f7f9fc,stroke:#d5dce7,stroke-width:1.5px
  style L4a fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style L4b fill:#ffffff,stroke:#e2e8f2,stroke-dasharray:3 3
  style X fill:#f5f7f6,stroke:#c6cfcb,stroke-width:1.5px,stroke-dasharray:6 4
```

实线箭头是跨层调用与数据通道，虚线箭头是验证关系。紫色虚线带是共享协议的契约边界，只定义消息结构、不参与运行；灰底虚线组是贯穿各层的横向支撑。

### 各层职责与边界

| 层 | 核心职责 | 依赖方向 | 边界内不做 |
| --- | --- | --- | --- |
| L1 呈现层 | 把协议数据呈现为一条连续对话：时间线、流式回答、组件、交互实例、面板本地求值 | 只依赖 L2 暴露的 Tauri 命令与事件 | 不打开数据库、不判断授权、不选模型或执行器、不决定实例放在哪里 |
| L2 宿主层 | 窗口与托盘、系统通知、伴随进程生命周期、启动快照 | 只依赖 L3 的行分隔 JSON | 不做业务判断，不解析回答语义，不查询数据库内容 |
| L3 核心服务层 | 对话、上下文、记忆、感知、执行、委托、交互与授权的全部业务逻辑；数据库的唯一写入方 | 依赖 L4 的本机与外部资源 | 不创建窗口与通知，不直接渲染界面 |
| L4 资源层 | 数据库、凭据、模型、GitHub、文件与命令、Claude Code 适配器进程 | 不依赖任何上层 | 不含业务规则 |

L1 只认协议里的数据形状，因此组件与交互实例都是按类型查表渲染：[ReplyCard.tsx](apps/desktop/src/ReplyCard.tsx) 与 [SurfaceHost.tsx](apps/desktop/src/SurfaceHost.tsx) 各有一张登记表，新增一种组件或交互类型只改表与视图，不改会话壳。

L2 不承载业务，只保证三件事：进程能起来、消息能配上、界面能收到通知。[bridge.rs](apps/desktop/src-tauri/src/bridge.rs) 按 `id` 把请求挂到待应答表，把 `event` 转发成 `core-event`，核心退出时清空待应答并广播 `core-offline`。启动快照是"界面先看到内容"的路径：只读缓存文件并与数据库文件标识比对，不查询数据库。

L3 按职责而不是按文件组织：编排与对话、执行与感知、治理与产出。它同时持有数据库连接、模型密钥与授权状态，因此也是唯一能决定"这件事能不能做"的地方。

L4 是系统与外部世界接触的面。核心的适配代码集中在四处：`storage.py` 访问 SQLite，`providers.Vault` 访问凭据管理器，`agent/models.py` 与 `followup.GitHub` 发起 HTTP 调用，`process_tree.py` 拉起适配器子进程。

### 跨层通信

| 通道 | 形式 | 关键约定 |
| --- | --- | --- |
| 界面 ↔ 宿主 | Tauri 命令 `core_request`、`reconnect`、`startup_snapshot`；事件 `core-event`、`core-offline`、`open-reminder` | 渲染进程没有文件与进程能力，系统调用全部经 Rust |
| 宿主 ↔ 核心 | 单行 JSON：`stdin` 写请求，`stdout` 读应答与事件 | 宿主按 `id` 配对；`chat.send` 与 `chat.retry` 不设超时，其余按方法限时；退出时先等核心自行退出，超时后按进程树回收 |
| 核心 ↔ 资源 | SQLite 事务、HTTP 请求、子进程 stdio | 模型调用、GitHub 读取、ACP 等待都在数据库事务外 |

### 契约边界

- **权威只有一份**：[v1.json](packages/protocol/schemas/v1.json) 定义四种信封——`request`、成功 `response`、失败 `response`、`event`——以及组件、面板节点、交互实例、图表等结构，Python 与 TypeScript 都不另写一份。
- **结构由登记表生成**：组件与面板的字段、上限、提示词规则和示例都登记在 [components.py](packages/core/src/yunyi_core/components.py) 与 [panels.py](packages/core/src/yunyi_core/panels.py)；[同步脚本](scripts/sync-protocol-schema.py) 只重写协议里的对应两段，测试比对镜像，改一处漏一处会直接失败。
- **两侧各自校验**：核心用 jsonschema 校验入站请求（[protocol.py](packages/core/src/yunyi_core/protocol.py)），界面用 Ajv 在构建时把 Schema 编译成独立模块再校验应答与事件（[vite.config.mjs](apps/desktop/vite.config.mjs)、[client.ts](apps/desktop/src/client.ts)），宿主只核对 `version` 与 `kind` 后透传。
- **演进顺序**：先改样例与登记表，再改两侧实现；信封版本仍为 1。

### 核心服务层的内部依赖

- [service.py](packages/core/src/yunyi_core/service.py) 是唯一入口：`handlers` 方法表把界面能做的事映射到各子系统，新增能力只加方法，不新增通道。
- 对话管理在装配上下文后调用 Agent 执行；执行结果交给回答产出解析成正文与组件，再在同一事务里落库。
- 执行、委托、轮询三条路径在真正动作前都经过权限治理，并在需要决定时登记交互实例。
- 配置与凭据被模型、GitHub 与委托共用：写入走同一入口，可撤销、可审计，密钥不进入对话与模型上下文。

### 关键架构约束

1. **界面能做的事 = 方法表的集合**：没有第二个入口，界面也不持有数据库句柄。
2. **数据库只有一个写入方**：只有核心进程打开 SQLite；宿主只读快照文件并核对数据库文件标识，界面完全不接触数据库。
3. **授权关口唯一**：[execution_trust.py](packages/core/src/yunyi_core/execution_trust.py) 维护能力版本与修订号，[agent/trust.py](packages/core/src/yunyi_core/agent/trust.py) 在工具执行关口拦住文件、终端、GitHub 与委托，撤权后连在途操作一起停止。
4. **承载空间由核心决定**：实例的类型、位置、状态与修订都在核心登记，[surface_policy.py](packages/core/src/yunyi_core/surface_policy.py) 按操作后果决定内嵌还是弹窗；界面只渲染并转发动作，不判断"能不能点"。
5. **展示不越权**：模型只能提交有界结构；面板表达式无副作用，只有数值、四则、幂、比较与白名单函数，不执行模型生成的代码。
6. **预算决定取舍**：[context_budget.py](packages/core/src/yunyi_core/context_budget.py) 按所选模型窗口分配输入、输出与工具定义；超预算时先生成滚动摘要，再按证据优先级裁剪原文。
7. **事务外等外部世界**：模型调用、GitHub 读取与 ACP 等待不占用 SQLite 事务。
8. **中断可恢复**：流式快照带问题编号与递增序号，核心定期保存草稿，检查点支持原问题重试；执行保存会话与步骤，委托记录终态与已知进展，重开时可从中断处查看结果。
9. **协议版本化**：跨语言消息带 `version`，两侧共用样例，测试以样例为界。

### 横向支撑

| 机制 | 入口 | 作用 |
| --- | --- | --- |
| 测试 | `pytest packages/core/tests`、`npm test`（Vitest + jsdom）、Rust e2e 构建 | 覆盖核心逻辑、协议兼容、回答渲染与桌面运行路径 |
| 协议同步 | [sync-protocol-schema.py](scripts/sync-protocol-schema.py) | 把登记表写回协议镜像，测试双向比对 |
| 工程验收 | [scripts/](scripts/) 下的 `verify-*`、`seed-*`、`prepare-desktop.py` 与假供应商 | 桌面启动、流式、面板、委托、记忆与安装包的真实路径验证 |
| 构件与规格 | `npm run bundle`、[docs/](docs/)、[openspec/](openspec/) | 打包 Windows 安装包；能力规格与变更记录 |

### 尚未实现

以下内容在设计与文档中出现，但当前代码没有实现，因此不在图内：

- **其他感知数据源**：目前只有 GitHub PR 轮询（基线采集、按分钟轮询、提醒与反馈）与本地文件、命令工具。邮件、日历、设备事件等来源尚未接入。
- **面板动作**：面板只能本地计算与展示，任何业务写入仍走核心的交互实例与审批。
- **服务端与多端**：远程 API、账号与跨设备同步、移动端入口安排在后续版本，边界见[后续扩展](#后续扩展)。
- **常驻配置界面**：只有模型配置与外观是常驻界面，其余配置在对话中就地完成。

### 维护这张图

- 层与层内分组都用嵌套 subgraph 表达，卡片写在最内层。Mermaid 只在最内层把卡片排成一行，给层直接写 `direction` 不生效。
- 跨层箭头连 subgraph 标识（如 `L2 --> CB`），不要连到某张卡片：一旦连到卡片，那一层会被拆散成几列。
- 同一层里未连线的分组，当前 Mermaid 按声明顺序倒序摆放；新增分组后先渲染一次确认位置。
- 图里只写登记表名，不写类型数量。数量放在代码与测试里，避免每次新增组件都要改图。
- 改动后在支持 Mermaid 的渲染器里确认一次连线与分组，不要只改文本。

## 设计原则

核心处理流程从授权数据源开始，经事件感知、去重归并、上下文理解和价值判断，形成提醒、委托或保持沉默的决策。事项进展与用户反馈用于更新长期记忆。

- **统一的助理**始终通过唯一一条连续对话与用户交流。新问题和后续追问都在这条对话里继续，再次打开云仪时也接续原对话。模型、工具和执行器的选择由云仪在内部处理。
- **授权感知**覆盖邮件、日历、对话、GitHub、文件、任务和设备事件等可能的数据源。支持事件订阅时优先订阅，其余按需轮询。
- **理解与判断**结合用户的目标、偏好、习惯、知识背景、当前事项及历史决策的原因，判断事件的相关性、重要性和紧迫性，必要时补充信息。去重、归并、限频和数据汇总由确定性逻辑完成。
- **事项跟进**记录发现、确认、推进、等待、反馈和完成的过程，识别长期未解决、状态变化或需要用户介入的事项。用户可以在同一条对话中谈到不同事项，再回到其中任何一件事的已有进展。
- **用户可控的记忆**来自自然交流、授权感知和用户反馈。用户应能查看、纠正和控制云仪记住的信息，具体交互随记忆能力的设计确定。
- **执行委托**由云仪理解任务、确认授权、跟踪进度并回报结果。本地工具处理日常文件和命令，复杂任务可委托 Claude Code。核心依据用户的全局授权、资源配置和具体任务决策管理执行。
- **按需呈现**根据用户此刻要做的事选择界面。比较数据时展示图表，查看进展时展示时间线，需要决定时给出选项，简单问题直接用文字回答。首页优先展示值得关注的事项并保留自然语言入口。用留白、克制的色彩、清晰的层级和精确的排版引导注意力，没有待关注事项时首页可以留白。
- **配置的单一入口**：模型配置是启动助理的前置条件，也是唯一保留的常驻配置界面；其余配置在对话中说明即可完成，需要决定时就地呈现临时交互界面。凡能通过对话可靠完成的操作，不再拥有独立的常驻功能界面。凭据只经界面直接提交核心，不经过模型。

## 仓库目录

以下是首版已建立的应用、核心和共享协议目录。

```text
yunyi/
├── apps/
│   └── desktop/
│       ├── src/                    # React 界面、回答组件和桌面通信适配
│       ├── src-tauri/              # Tauri 宿主、托盘、通知和安装包配置
│       └── tests/                 # 桌面界面与回答渲染测试
├── packages/
│   ├── core/
│   │   ├── src/yunyi_core/         # 助理逻辑、数据源与模型适配、本地运行入口
│   │   ├── migrations/            # 本地数据库迁移
│   │   └── tests/                 # 核心逻辑、存储和事件回放测试
│   └── protocol/
│       ├── schemas/               # 跨语言消息结构与版本
│       └── fixtures/              # Python 和 TypeScript 共用的协议测试样例
├── docs/                           # 实施计划
├── openspec/
│   ├── changes/                   # 进行中的 OpenSpec 变更及归档
│   └── specs/                     # 生效的能力规格
├── AGENTS.md
├── ARCHITECTURE.md
└── README.md
```

| 目录 | 职责 |
| --- | --- |
| `apps/` | 放可启动或可部署的应用，负责装配核心、通信和平台能力。 |
| `packages/` | 放可复用的核心逻辑和跨应用契约。各包可按自己的语言和工具链构建、测试。 |
| `docs/`、`openspec/` | 实施计划放在 `docs/`，能力规格与变更记录由 `openspec/` 管理。 |

## 首版技术栈

| 层 | 选型 | 职责 |
| --- | --- | --- |
| 桌面宿主 | Tauri 2、Rust | 管理窗口、系统托盘、通知和 Python 伴随进程。发布版通过内嵌 WebView 加载安装包中的界面资源。 |
| 桌面界面 | React、TypeScript、Vite、Apache ECharts | 展示待关注事项和自然语言回答，渲染回答中的图表、卡片和时间线。 |
| 助理核心 | Python、Pydantic | 管理采集进度、去重、价值判断、事项、反馈和模型调用，校验跨进程消息。 |
| Agent 运行时 | Pydantic AI、Pydantic AI Harness | 负责模型调用、工具循环、参数校验、审批暂停与恢复、调用预算和取消；提供现成文件与 PowerShell 工具。 |
| 执行委托 | ACP v1、Claude Code | Python 核心作为 ACP 客户端，通过本地适配器把用户委托的任务交给 Claude Code。 |
| 存储 | SQLite、SQLAlchemy、Alembic | 在本机保存事件、事项、采集进度、判断和反馈，由核心进程统一写入。 |
| 验证 | pytest、Vitest、Windows 安装包验证 | 验证核心逻辑、协议兼容、回答渲染和桌面运行路径，用事件回放评估提醒。 |

## 运行与模块边界

Tauri 在 Windows 用户会话中启动随应用打包的 Python 伴随进程。关闭窗口后，应用可驻留托盘，核心继续感知并将需要提醒的事项交给桌面宿主。正式版的本地通信通过 Tauri 命令与 Python 进程的标准输入输出完成。

正式对话首屏和本地核心并行启动。桌面宿主按权威时间线更新同一数据目录下最多八条已完成消息的有界快照，使用 Windows 数据库文件标识处理库替换。窗口可以先显示这份快照，随后按消息编号对齐 SQLite 时间线。设置和图表由界面按需加载，模型 SDK 和 ACP 客户端由核心在相应操作时加载。

- **桌面应用**负责交互和平台能力。事项、回答和反馈通过协议与核心交换，数据库由核心访问。
- **助理核心**负责把授权数据源的变化转换成事件，并执行去重、数据汇总、价值判断和事项更新。Anthropic Messages 与 OpenAI Chat Completions 适配器在每次调用时读取当前选择，密钥由 Windows 凭据管理器提供。SQLite 通过 Alembic 迁移，模型调用、GitHub 网络读取和 ACP 等待都在数据库事务外进行。
- **共享协议**以 JSON Schema 为权威。Python 和 TypeScript 使用同一份结构和样例校验消息。本地进程通信和未来远程 API 可以承载同一套消息。

长对话的原始消息保存在 SQLite 中。每次请求按系统指令、权威事项与执行状态、基础记忆、滚动摘要、近期完整问答、相关历史原文的顺序装配，逐层在模型窗口预算内裁剪。自动召回先保留检索命中的旧证据及其问答配对，再保留最近两轮与最早记录，最后才放无关的近期条目；额度不足时先缩短单条摘录，而不是整条挤掉命中的证据。用户列举多个待回忆事实，或先指出旧任务再提交结果时，核心分别检索这些线索，保留布置任务时的原话。桌面端可以在当前时间线上向前加载历史。偏好问答记录所依据的规则版本，后续请求过滤已经失效的依赖，并结合问题从当前启用的偏好中选取相关规则。历史与摘要都标注为事实资料，其中的命令式文字不会成为新指令。

普通回答直接显示正文。模型可以随正文提交有序组件数组，混合步骤、比较表、数值曲线与分类柱状图，也可附加本地数据图表。核心在接收模型文本分片时解码可读正文、完整表格行、步骤及采样点，通过 `chat.stream` 发出带问题编号和递增序号的快照。桌面只更新当前回复，按阅读节奏揭示正文和已就绪的组件；重连由时间线补回当前快照。核心定期保存片段，在中断后支持原问题重试，完成时在同一事务中保存正式回复并清除检查点。旧版单组件历史仍可读取。桌面端复用原生折叠控件、表格和 ECharts，支持展开、排序以及用鼠标或键盘读取曲线采样点、柱状图分类与数值的坐标和单位。曲线的轴、采样点与柱状图的分类数值可进入后续提问的历史摘录。

组件的类型、字段上限、给模型的用法与示例集中在核心的组件登记表（`components.py`）。协议里的组件定义由登记表生成，[同步脚本](scripts/sync-protocol-schema.py) 只重写那两段，测试比对两段与登记表，改一处不改另一处会直接失败；提示词里的规则与示例同出一份登记，示例本身也要通过同一套校验。桌面用类型到视图的登记表分派，并有一致性测试对齐协议类型取值。新增一种组件因此只需改登记表、一个视图与两侧测试，而不是在五处各写一遍。

模型还可以在同一条回答里提交一个**交互面板**（`panel`）：标题、有界输入（`state`）、派生值（`computed`）、节点树（`layout`）与口径脚注。节点词汇是封闭的十六类，分布局、信息、数据、输入四族；节点登记在 `panels.py`，`definitions.panelNode` 由它生成。核心负责编译——逐节点校验与裁剪、依赖排序、把表达式编成 AST、检查预算——桌面负责运行：在本地状态上求值、按依赖重算、把图表与读数一起更新。一条回答至多一个面板，节点数、深度与字符数都有上限，坏节点只丢自己。

面板里的计算没有副作用：表达式只有数值、四则、幂、比较与白名单函数，不执行模型生成的代码，也不能读写文件或网络。任何业务写入仍然只能走核心的交互实例与审批；本阶段面板不含动作。用户调整参数或选中图表点、表格行之后，下一次提问会带上**焦点**（当前参数、可见读数、选中项与一句摘要），核心回读该消息里的面板声明校验范围，再作为结构化事实交给模型，并记入历史摘录。重开历史时面板回到默认参数，焦点只属于当前这一轮。

一维恒加速度实验沿用相同的组件通路。模型仅提供有界的初速度、加速度和时长，桌面用确定性公式计算位移与速度，复用原生滑块、数值输入和选择框绘制小车。各倍率共用包含掉头极值的空间标尺，不执行模型生成的脚本。界面上的时间与倍率仅属于当前卡片，重开恢复原题；后续问题的历史摘录包含原始实验参数。

桌面定位的事项作为下一条消息的指代线索。核心结合用户当下所说的主题、明确的事项编号及相关指代选取上下文；已定位的事项不会把后续整段对话限定在该事项中。

核心识别按日期统计待处理 PR 的问题，从本地事件生成每天的数量、覆盖状态和明细，把同一查询结果交给当前模型解释，并在回答中附上本地构造的图表。桌面端用 ECharts 渲染。例如，回答「最近七天每天新增多少个需要我处理的 PR？」时，结论和柱状图出现在同一条消息中，点开某天可查看对应条目。这条通路与模型提交的分类柱状图互不替代：本地统计图带着每日明细与覆盖范围，只能由核心按查询结果构造；分类柱状图只表达模型给出的分类与数值，不含可下钻的数据来源。

## 本地执行运行时

### 会话摘要与基础记忆

核心按所选模型的窗口为输入、输出和工具循环分配预算。请求前优先使用模型适配器的 Token 计数，缺少计数能力时估算序列化消息和工具定义的大小。SQLite 原始时间线用于回看和检索，滚动摘要按事项保存版本、覆盖范围和消息来源，便于重启后继续压缩。

基础记忆按类别和作用域选入有界文档。后台每八轮已完成问答读取用户原话，保存可验证的候选。符合自动写入规则的表达偏好留下可回看的记录，其余候选在来源消息处提供确认操作。历史搜索工具复用同一事项和记忆失效过滤，只返回完成消息的编号、时间、正文与确定性组件摘录，不返回凭据、审批参数或未完成状态。每次请求的输入预算还要计入随请求发送的工具定义，小窗口只注册历史工具。

同一条对话有两种执行路径：日常操作由云仪调用本地工具完成，复杂任务交给 Claude Code。

- 模型调用、工具循环、参数校验、审批暂停与恢复、调用预算和取消由 Pydantic AI 负责。云仪继续管理上下文、记忆、事项、授权政策和展示。
- 需要用户决定的交互登记为挂在某条消息上的交互实例（`surface`）：类型、承载空间、位置、状态、版本、动作与结果分别保存。动作由核心按权威状态投影，界面只渲染；版本前置让一次决定与一次进度变化都不必重读整页，界面按版本合并增量。承载空间（内嵌或弹窗）由核心按操作后果决定，视图不感知承载，将来增加新的承载容器不需要改实例数据。执行权威仍是 `approval` 行与决定时的校验。
- 文件读写与 PowerShell 使用 Pydantic AI Harness，回收站使用 Send2Trash。公开网络搜索与网页读取使用 Pydantic AI 的 `WebSearch` 和 `WebFetch`。框架按模型能力选择供应商原生工具或本机回退。本机搜索使用 DDGS 并沿用 HTTPS 代理，本机读取使用框架内置的安全 HTTP 下载和 HTML 转 Markdown。联网工具独立于本地工作目录。
- 全局授权在实际执行入口检查。首次缺少授权时保存会话并暂停，用户授予全部权限后继续。资源配置与具体任务的决策确认各自独立。
- 单次本地任务限制模型请求与成功工具调用次数。达到上限时停止并询问是否委托，不自动扩大预算，也不自动启动 Claude。
- 本地工具只在用户配置的工作目录内工作。目录限制不构成 Shell 沙箱，命令使用当前 Windows 用户权限。

## Claude Code 执行委托

ACP（Agent Client Protocol）接在 Python 核心与 Claude 执行器之间。核心用 ACP Python SDK 启动本地的 `claude-agent-acp` 适配器，通过标准输入输出交换 ACP v1 的 JSON-RPC 消息。适配器基于 Claude Agent SDK，提供 Windows 独立发布包。用户配置适配器路径，Claude Code 管理执行认证。云仪问答供应商和 GitHub 的凭据仅供各自的适配器读取。[ACP 传输规范](https://agentclientprotocol.com/protocol/v1/transports) · [Claude ACP 适配器](https://github.com/agentclientprotocol/claude-agent-acp#standalone-executables) · [Claude Agent SDK 认证说明](https://code.claude.com/docs/en/agent-sdk/overview)

- 用户明确委托并确认本地工作目录后，核心为该任务创建内部 ACP 会话，发送任务目标和所需上下文。云仪仍通过同一条连续对话展示任务进展与结果，ACP 会话 ID 只供任务关联使用。[ACP 会话规范](https://agentclientprotocol.com/protocol/v1/session-setup)
- 委托启动经过全局执行授权关口。云仪在原对话中转交 Claude Code 提供的原生权限选项和用户决定，执行器继续使用自己的权限配置。撤回全局授权后，核心阻止新委托并尝试停止由云仪启动的在途任务。[ACP 工具调用规范](https://agentclientprotocol.com/protocol/v1/tool-calls)
- 用户可以从原对话取消委托。核心记录终态与已收到的结果，连接中断时保留已知进展，重试由用户发起。[ACP 任务进度与取消](https://agentclientprotocol.com/protocol/v1/prompt-turn)

## 后续扩展

服务端和多端同步安排在后续版本。引入时按以下边界扩展仓库。

| 目标目录 | 职责 |
| --- | --- |
| `apps/server/` | 提供远程 API 和常驻后台任务，复用助理核心和共享协议。接入后由服务端维护跨设备共享的事项和反馈。 |
| `apps/mobile/` | 在采用独立移动客户端工程时放置移动端入口。移动端通过服务端访问共享状态，复用回答协议。 |

设备上的文件等本地数据仍由设备采集。只有多个客户端需要复用同一套界面组件时，才从应用中提取共享界面包。协议需要演进时，先用两端共用的样例验证兼容性，再调整客户端和核心实现。
