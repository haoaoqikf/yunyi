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
| 资源层 | 由核心适配 | SQLite 存放业务数据，Windows 凭据管理器保存密钥。模型供应商与执行器通过各自的适配入口接入。 |
| 共享契约 | [packages/protocol/](packages/protocol/) | 维护请求、响应和事件的 JSON Schema 及共用样例。 |

## 运行边界

- **启动与恢复**。宿主启动 Python 伴随进程并提供有界的启动快照。界面可用有效快照先显示近期消息，随后以核心时间线为准。核心投影真实生成阶段及可渲染内容，网页登记即发布资源引用，并保存流式回复检查点，支持中断后回看及从原问题重试。[桌面运行规格](openspec/specs/desktop-runtime/spec.md) · [丰富回答规格](openspec/specs/rich-replies/spec.md)
- **业务状态与权限**。核心决定交互实例的承载方式、可用动作和版本，并在执行入口校验授权。界面转发动作并合并核心返回的状态。核心校验联动面板及其受限表达式，OpenUI 组织布局并复用经过验证的视觉组件；明确请求的普通静态图经只读的模型结构化输出交付；核心分开投影正文与验证后的图形，前端只消费现有组件协议，OpenUI 不读取模型原始参数。聊天提交由 OpenUI 无头层调度，实际发送、取消、业务状态、输出快照与存储仍走原有核心协议。[交互实例规格](openspec/specs/interaction-surfaces/spec.md) · [交互面板规格](openspec/specs/interface-panels/spec.md) · [全局执行授权规格](openspec/specs/global-execution-trust/spec.md)
- **流程图呈现**。流程图与统计图共享阅读层级但使用独立渲染器；OpenUI 组织块并渲染常用统计图。React Flow 读已验证语义，ELK Worker 只排序、排线，不接触模型协议、权限或原生命令。生成中槽位稳定，完成后按当前字体的节点尺寸提交正式布局。其它图解保留原视图，先验收一屏再决定迁移。
- **对话资源**。核心登记用户附件、助手生成的内容和已授权文件，保存稳定标识与递增版本；消息只携带元数据引用，正文按 4 MB 分块经受限读取通道获取。资源文件位于数据根的 `resources/<标识>/<版本>.bin`，生成网页在登记时把同目录素材内联为离线页面。桌面按登记类型分派视图；沙箱仅提供有界的尺寸反馈，是否内嵌由桌面空间和用户选择决定。并排与全宽预览复用同一资源实例。网页在无同源权限的沙箱中运行。外部网页链接交给系统浏览器。资源契约见[对话资源规格](openspec/specs/conversation-resources/spec.md)。
- **产物交付与高影响动作**。Python 核心决定生成资源的存放位置，下载与导出走专用工具、按独立的默认下载目录或已授权的目标交付。外部发送和扣款的具体确认独立于全局授权，仅由可信表面驱动，核心固定确认内容并防止重复派发。任意 PowerShell 和 ACP 的权限不由这个确认服务接管。[本地执行规格](openspec/specs/local-execution/spec.md) · [高影响确认规格](openspec/specs/high-impact-confirmation/spec.md)
- **本地运行时**。Pydantic AI 管理模型调用、工具循环和暂停恢复。核心持有事项、会话上下文、配置与授权，按当前任务中解析的项目目录运行项目文件工具和通用 PowerShell；长期目录只是已知候选。没有项目时只读文件以用户主目录为范围。硬件查询和音量等系统动作走固定工具，不使用项目目录。PowerShell 使用当前 Windows 用户权限，工作目录配置不构成隔离边界。[本地执行规格](openspec/specs/local-execution/spec.md)

### Claude Code 执行委托

用户明确委托后，核心在授权范围内通过 ACP 启动本地适配器并跟踪任务。Claude Code 管理自身的认证与工具权限，云仪在原对话转交权限选项、进度和结果。[执行委托规格](openspec/specs/acp-delegation/spec.md)

## 演进与当前范围

- 新增跨层能力时先更新共享契约和共用样例，再同步两端实现。统一回复面板与其节点的协议定义由核心登记表经[同步脚本](scripts/sync-protocol-schema.py)生成。
- 主动感知通过仓库外任务实现。核心管理任务登记、到期唤醒、执行授权、运行记录和投递。任务脚本自行选择授权数据源与变化条件，保存各自的检查点。观察脚本提交结构化事件，核心统一记录、归并与投递；仓库不包含具体观察器。现有及计划中的能力以 [OpenSpec 主规格](openspec/specs/)和[实施计划](docs/PLANS.md)为索引。
- 服务端、移动端与多端同步属于后续扩展。远程入口优先复用核心和协议，跨设备共享状态届时由服务端负责，设备本地数据仍由设备采集。

## 后台任务脚本契约

- 路径为个人数据目录中的 `tasks/<任务 ID>/`，默认根目录为 `%USERPROFILE%\.yunyi`。登记已通过语法检查的相对 `.ps1` 入口。编辑通过新版本入口登记，核心在启动前核对脚本摘要。
- 使用 UTF-8 在标准输出写入一个 JSON 对象。旧任务继续使用 `silent`、`conversation`、`notification` 或 `failed`。旧投递附 `text`、`source` 和稳定的 `key`。
- 观察任务使用 [v1 JSON 契约](packages/protocol/schemas/observation-event-v1.json)（`kind=event`、`version=1`）。示例是协议数据，实际采样与规则保存在对应任务目录：
  ```json
  {"kind":"event","version":1,"id":"episode17-open","source":"local-windows","subject":"memory","type":"alert","time":"2026-12-04T05:00:00Z","facts":{"usage_percent":91,"threshold_percent":85}}
  ```
  `type` 是 `alert` 或 `recovered`。时间包含时区，`facts` 为简短的标量键值。无变化用 `silent`，失败用 `failed`。同一事件重试沿用 ID；一次异常到恢复对应同一来源和对象。
- 核心按任务、来源和事件 ID 去重；按来源和对象识别首次异常、持续异常和恢复，并拒绝较旧的状态覆盖。投递设置在任务登记时确定：`notification` 首次异常发系统通知，恢复只进时间线；`conversation` 仅写对话；`silent` 只留记录。任务详情包含最近事件。Windows 休眠或云仪退出时不采样；独立上报入口留到确需外部调度时再接入。
- 私有来源凭据通过任务专用的安全表单提交，脚本通过 `YUNYI_TASK_SECRET` 读取。各类来源的权限和字段由脚本约定。
- 同时最多运行两个任务。每条任务最多保留一项在途执行。每日任务只补发两小时内的最新一期，间隔任务恢复后执行一次。系统休眠或云仪退出期间等待核心恢复。

### 项目发现
- 任务外置的 PowerShell 采集器只读指定公开 GitHub Releases，每天最多自动检查一次（首次立即建立基线）。向核心返回限长的 [project-releases v1](packages/protocol/schemas/project-releases-v1.json)，不发送项目名、对话记录或任务凭据给 GitHub。用户也可经通用任务机制使用自己的观察器。
- 核心以关注项和发布标签去重。当前项目的相关发布进入时间线旁的发现投影，不写消息；版本影响文本仍需同时满足关注词、明确版本、影响线索和已选提醒才写对话。一次任务最多一次系统通知，暂停、停止或撤权后拒收该次运行的迟到结果。
- 「值得看看」是对话周边入口，不是第二个时间线。现阶段自动提议从最近明确提到的项目与少量技术栈生成，可登记其他公开 GitHub 仓库。入口使用结构化状态，正文和原始采集结果不交给模型排行。
