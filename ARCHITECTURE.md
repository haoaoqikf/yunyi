# 云仪架构

云仪首版在单台 Windows 设备上运行。桌面界面呈现连续对话与提醒，后台核心采集授权数据、维护事项并处理问答和执行。项目采用 Monorepo，应用、核心和跨语言协议可以在同一提交中演进。产品定位与启动方式见 [README](README.md)，交付顺序见[实施计划](docs/PLANS.md)。

## 设计目标

- 由本机核心统一管理业务状态、授权和数据写入，窗口关闭后仍可通过托盘保持后台运行。
- 让界面通过结构化消息呈现业务状态，并在核心启动、断开或重连时恢复对话。
- 用共享契约约束跨进程通信，使业务核心与桌面框架独立演进。

## 分层架构

```mermaid
flowchart TD
    UI["呈现层 · React / TypeScript"] -->|Tauri 命令与事件| Host["宿主层 · Tauri / Rust"]
    Host -->|标准输入输出 · 逐行 JSON| Core["核心服务层 · Python"]
    Core --> Resources["资源层 · SQLite / Windows 凭据 / 外部服务"]
```

依赖从上层指向下层。应答和事件沿既有通道送回界面。共享协议定义消息契约，供两端校验。

### 仓库目录

| 层或契约 | 入口 | 职责 |
| --- | --- | --- |
| 呈现层 | [apps/desktop/src/](apps/desktop/src/) | 展示时间线、回复组件和交互实例，管理草稿、滚动位置及面板局部状态。实现约定见[前端规范](docs/FRONTEND.md)。 |
| 宿主层 | [apps/desktop/src-tauri/](apps/desktop/src-tauri/) | 管理窗口、托盘、系统通知与伴随进程，配对请求和响应并转发事件。 |
| 核心服务层 | [packages/core/](packages/core/) | 管理采集、事项、对话、记忆、工具执行与授权。SQLite 由核心独占访问，外部调用在数据库事务之外执行。 |
| 资源层 | 由核心适配 | SQLite 存放业务数据，Windows 凭据管理器保存密钥。模型供应商、GitHub 和执行器通过各自的适配入口接入。 |
| 共享契约 | [packages/protocol/](packages/protocol/) | 维护请求、响应和事件的 JSON Schema 及共用样例。 |

## 运行边界

- **启动与恢复**。宿主启动 Python 伴随进程并提供有界的启动快照。界面可用有效快照先显示近期消息，随后以核心时间线为准。核心保存流式回复检查点，支持中断后从原问题重试。[桌面运行规格](openspec/specs/desktop-runtime/spec.md) · [丰富回答规格](openspec/specs/rich-replies/spec.md)
- **业务状态与权限**。核心决定交互实例的承载方式、可用动作和版本，并在执行入口校验授权。界面转发动作并合并核心返回的状态。模型提供的界面内容经核心校验后按有限结构渲染，面板只在本地执行受限表达式求值。[交互实例规格](openspec/specs/interaction-surfaces/spec.md) · [交互面板规格](openspec/specs/interface-panels/spec.md) · [全局执行授权规格](openspec/specs/global-execution-trust/spec.md)
- **本地运行时**。Pydantic AI 管理模型调用、工具循环和暂停恢复。核心持有事项、会话上下文、配置与授权，按用户配置的工作目录运行文件工具和 PowerShell。PowerShell 使用当前 Windows 用户权限，工作目录配置不构成隔离边界。[本地执行规格](openspec/specs/local-execution/spec.md)

### Claude Code 执行委托

用户明确委托后，核心在授权范围内通过 ACP 启动本地适配器并跟踪任务。Claude Code 管理自身的认证与工具权限，云仪在原对话转交权限选项、进度和结果。[执行委托规格](openspec/specs/acp-delegation/spec.md)

## 演进与当前范围

- 新增跨层能力时先更新共享契约和共用样例，再同步两端实现。回复组件与面板节点的协议定义由核心登记表经[同步脚本](scripts/sync-protocol-schema.py)生成。
- 当前主动感知来源为授权 GitHub 仓库的 PR。现有及计划中的能力以 [OpenSpec 主规格](openspec/specs/)和[实施计划](docs/PLANS.md)为索引。
- 服务端、移动端与多端同步属于后续扩展。远程入口优先复用核心和协议，跨设备共享状态届时由服务端负责，设备本地数据仍由设备采集。
