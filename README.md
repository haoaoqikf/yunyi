<p align="center"><img src="apps/desktop/src/design-system/icons/yunyi-mark.svg" width="72" height="72" alt="云仪标志"></p>
<h1 align="center">云仪 · Yunyi</h1>
<p align="center"><strong>一个持续感知、主动发现、随意图生成界面的个人 AI 助理。</strong></p>
<p align="center">Windows x64 · 开发者预览 · <a href="LICENSE">MIT License</a></p>
<p align="center">
  <a href="#生成式界面">生成式界面</a> ·
  <a href="#三件可以试的事">使用场景</a> ·
  <a href="#在-windows-从源码启动">快速开始</a> ·
  <a href="ARCHITECTURE.md">架构</a> ·
  <a href="https://github.com/haoaoqikf/yunyi/issues">反馈</a>
</p>

![云仪桌面：同一回答中的趋势图、数据表与交互筛选器](.github/assets/workspace.webp)

*真实模型生成的交互界面，使用虚构数据，截图来自 Chromium 桌面前端。*

## 云仪是什么

云仪把一个持续对话的个人助理与一个可动态编排的工作空间结合起来。提出问题、阅读资料、分析数据、调整参数、交办任务，都从同一个输入入口开始。

- **主动感知**：围绕近期研究兴趣和明确关注的目标寻找公开线索，合并重复信息，在值得查看时浮出发现卡。
- **理解与表达**：简单问题直接回答；复杂问题由 AI 组织图文、指标、证据和控件，利用桌面空间形成完整的信息界面。
- **持续行动**：在授权范围内执行本地操作与后台任务，按需委托 ACP 编程 Agent，保留运行记录和当前成果。
- **上下文连续**：回到历史问题、继续追问或调出之前的工作现场；在本机维护可查看和纠正的长期记忆。

## 生成式界面

**结构自由，规则统一。** AI 负责理解意图、组织内容、选择组件与编排空间；核心校验结构和数据，前端按统一设计体系渲染。

| 基础组件 | 数量 | 表达能力 |
| --- | ---: | --- |
| 空间布局 | 5 | 纵向、横向、网格、分隔、分组 |
| 信息表达 | 5 | 文字、指标、标签、进度、时间线 |
| 媒体 | 2 | 图片、图标 |
| 数据可视化 | 4 | 表格、矩阵、统计图、工程图 |
| 交互控件 | 10 | 折叠、滑块、数字、单选、开关、文本输入、多选、日期时间、区间、按钮 |
| HTML 扩展 | 1 | 沙箱内的自定义交互与可视化 |
| **合计** | **27** | 递归组合，按需生成 |

统计图组件包含折线、柱状、面积、柱线组合、散点、直方、箱线、热力、饼、环、漏斗、瀑布、矩形树、桑基和关系网络；工程图支持流程、架构、状态、时序、甘特与 ER 图。另有矩阵和 CSV 坐标地图。

控件与图表可以共享本地状态；数值计算、受支持的筛选、视图更新无需每次重新调用模型。用户可以调整参数、核对数据、重置选项，再明确发起下一次分析。

<details>
<summary>查看窄窗、深色模式与自定义交互示例</summary>

<p align="center"><img src=".github/assets/workspace-narrow.webp" width="340" alt="窄窗深色模式下的筛选控件"></p>

![HTML 交互演示和原生说明处于同一卡片](.github/assets/html-preview.webp)

*窄窗截图为隔离测试；HTML 截图来自真实模型的 Canvas 立方体演示。原生组件优先，特殊交互按需在隔离的 HTML 沙箱中运行。*

</details>

## 三件可以试的事

### 01 · 把答案变成可操作的界面

> 用示例数据比较甲乙公司过去六个季度的营收。把趋势、关键指标和解读放在一起，加上公司多选与季度筛选。

可以让 AI 生成图表和可调参数，也可以上传 CSV，按指定列筛选、汇总、比较和查看原始数据。追问时保留已有结果；普通读取和展示不会修改原文件。

### 02 · 让有价值的变化自己浮出来

> 我在研究浏览器兼容性，想持续了解有没有值得深入看的公开资料。

「发现」结合近期对话和研究目标寻找相关线索，展示依据和来源。浮卡不抢走当前工作；之后也可说「打开发现」查看。

<details>
<summary>查看发现列表</summary>

![发现页面展示相关线索、来源和进一步研究入口](.github/assets/discovery.webp)

*实际前端截图，使用受控公开来源与模型测试数据，并非实时新闻。*

</details>

### 03 · 把需要反复检查的事交给后台

> 一分钟后在对话中提醒我检查报告，只提醒一次。
>
> 持续观察系统内存，使用率超过 90% 时提醒我。

定时任务和持续监控拥有独立的计划、运行记录与投递方式。通过「查看后台任务」检查状态、暂停或继续。后台执行以本机核心运行及相关授权为前提。编程任务也可按需委托已安装或经用户确认安装的 ACP Agent。

## 技术架构

```mermaid
flowchart TD
  U["用户意图"] --> A["Python 核心 · 模型 / 记忆 / 工具 / 调度"]
  A <--> W["本机 Worker · 文件 / 终端 / ACP"]
  A --> P["结构化协议 · HTTP / WebSocket"]
  P --> H["Tauri / Rust · 本机宿主"]
  H --> V["React · 递归布局与交互运行时"]
  V --> D["统一设计系统 / 图表 / HTML 沙箱"]
  A <--> S["SQLite · 本地状态"]
  A <--> M["所选模型与外部服务"]
```

React + TypeScript + Tailwind + shadcn/ui 负责呈现，ECharts、React Flow 与 ELK 负责可视化，Tauri + Rust 管理桌面宿主，Python + Pydantic AI 管理智能决策与业务状态。跨进程契约采用 JSON Schema。详见[项目架构](ARCHITECTURE.md)与[前端规范](docs/FRONTEND.md)。

## 在 Windows 从源码启动

当前为 Windows x64 开发者预览，尚未提供公开安装包。需要 WebView2 Runtime、Node.js 22.12+、Python 3.12、Rust、Microsoft C++ Build Tools 和 Windows SDK。参考 [Tauri 构建环境](https://v2.tauri.app/start/prerequisites/)。

在 PowerShell 中执行：

```powershell
git clone https://github.com/haoaoqikf/yunyi.git
cd yunyi
python -m venv .venv
.venv/Scripts/python -m pip install -c packages/core/requirements-dev.txt -e "packages/core[dev]"
npm ci
.venv/Scripts/python scripts/prepare-desktop.py
npm run desktop
```

### Windows 安装包

完成上述依赖安装和 `prepare-desktop.py` 后，运行以下命令构建 x64 NSIS Release 并检查包体（使用同一 Python 虚拟环境）：

```powershell
npm run tauri -w @yunyi/desktop -- build --bundles nsis
.venv/Scripts/python scripts/desktop-package-size.py
```

默认构建以下载体积为优先：冻结核心仅收集产品实际使用的 Harness 能力，Python 模块保持可随机读取的索引归档，交给 NSIS 的整体 LZMA 压缩，Rust 使用体积优先 Release。该策略会增加安装后的核心磁盘占用；若优先节省安装盘空间，设置 `$env:YUNYI_CORE_COMPACT_DISK="1"` 后重新准备核心和打包。排查动态依赖问题可临时设置 `$env:YUNYI_CORE_FULL="1"` 使用完整收集，诊断完移除环境变量并重新构建。源码开发、客户端与服务端各自的资源加载路径保持不变。

体积检查分别报告冻结目录和实际 NSIS 安装包大小，40 MiB 为首轮警戒目标（可调整），`--strict-budget` 可启用强制预算检查，`--installer <path>` 可明确指定产物。安装包检查与功能验收分开记录。

启动后，在「设置 → 供应商管理」添加自己的模型 API 密钥，按供应商实际支持的上下文容量配置模型。测试连接并保存，在「当前问答」选择默认模型。最大输出可留空使用供应商默认行为。

在输入框提问即可。Enter 发送，Shift+Enter 换行；「＋」添加附件，也可直接粘贴图片。说「打开历史」查找过去的回答。

## 本机网页端

从桌面右上角点击「网页端」，或在源码目录运行：

```powershell
npm run build
.venv/Scripts/python -m yunyi_core --role web
```

同一份 React 界面、会话与后台任务由本机 Server 提供；浏览器关闭不停止 Worker。入口只监听回环地址，连接码一次有效。Server 重启后从可信入口重新打开；外部网页使用新标签页。该网页入口不开放局域网或公网。

## Android 局域网客户端（开发预览）

手机和电脑使用同一服务端，历史与生成式组件共享，手机根据实际屏幕重新排版。电脑云仪右上角选择「移动端」，选择 Wi-Fi 私有 IPv4 地址，开启局域网并生成二维码；在 Android 应用扫码（也可粘贴配对码）。可在电脑撤销每个设备。请仅在可信 Wi-Fi 中启用，Windows 防火墙只允许专用网络的所选端口（默认 TCP 17680），无需设置公网映射。电脑停止 Server 后手机暂不可用。

更新电脑端时先重新安装 Python 核心依赖（`.venv/Scripts/python -m pip install -e packages/core`）。构建预览 APK（仅 ARM64）：安装 JDK 17、Python 3.12、Android SDK Platform 36 和 37、Build Tools 36.0.0 和 37.0.0、NDK 27.2.12479018、Rust 1.92+（aarch64-linux-android target）后，设置 `JAVA_HOME`、`ANDROID_HOME`、`NDK_HOME`，执行：

```powershell
npm ci
npm run android:build
```

默认构建非调试的优化 Release APK，并自动打印包体分类和最大文件；输出位于 `apps/android/src-tauri/gen/android/app/build/outputs/apk/`。本地开发预览默认使用原 Android 调试签名（同一电脑、同一密钥可覆盖此前调试 APK）；公开发行前设定自己的持久签名密钥，通过环境变量 `YUNYI_ANDROID_KEYSTORE`（绝对路径）、`YUNYI_ANDROID_STORE_PASSWORD`、`YUNYI_ANDROID_KEY_ALIAS`、`YUNYI_ANDROID_KEY_PASSWORD` 四项配置。密钥与密码不得提交到仓库。不同签名不能覆盖升级，请先确认设备历史配对数据再决定是否更换签名。

需要开发诊断时使用 `npm run android:build:debug`。查看已有 APK 大小或对比旧 APK：

```powershell
npm run android:size -- "D:\path\new.apk" --baseline "D:\path\old.apk"
```

统计使用 APK 内实际压缩字节（与安装后占用不同），默认 Release 构建严格检查 30 MiB 预算、ARM64 ELF、ZIP 完整性和 APK 签名；独立统计历史 APK 时仍可选 `--max-mib 30` 或 `--verify-release`。原生 Release 编译阶段直接关闭调试信息并剥离符号，避免 Gradle 未实际剥离时将符号带入 APK；保留独立 Debug 构建用于原生调试，R8 映射文件仍由构建工具生成。移动端仍保留图表、工程图、PDF、历史、设备配对和交互控件；不含手机本地 Worker、后台系统推送或移动内联 HTML 执行。原生真机验收状态见 OpenSpec。

## 数据与权限

- 会话、附件、生成资源与任务默认保存在 `%USERPROFILE%\.yunyi`；模型及任务凭据由 Windows 凭据管理器保存。保留重要文件的独立备份。
- 使用在线模型、搜索和网页时，必要的指令、历史、记忆、图片或查询可能发送给所选服务。请勿提交不允许外发的资料。
- 普通问答和图表不需要本地执行授权。开启「永久授权全部功能」后，云仪可按当前 Windows 用户权限运行 PowerShell、跨目录读写文件；工作目录不是隔离边界。ACP 执行器另有自身账号与权限设置。
- 可说「查看你的权限」或「撤回全部授权」，确认后生效；托盘也可急停撤权。关闭窗口或从托盘退出界面均保留独立 Server 和 Worker。单机角色管理命令见[桌面验收说明](tests/desktop/README.md#单机三角色)。

## 开发与反馈

| 入口 | 内容 |
| --- | --- |
| [项目架构](ARCHITECTURE.md) · [前端规范](docs/FRONTEND.md) | 系统边界、协议、视觉与生成式交互 |
| [长期规划](docs/PLANS.md) · [产品规格](openspec/specs/) | 产品方向、行为约定与验收标准 |
| [贡献指南](CONTRIBUTING.md) · [桌面测试](tests/desktop/README.md) | 本地开发、复现、测试与提交 |
| [Issues](https://github.com/haoaoqikf/yunyi/issues) | 报告问题与建议 |

当前仍在快速迭代，浏览器回归不等同于 Windows 原生 WebView2 完整验收。反馈时请附系统版本、提交号、复现步骤以及预期与实际结果，避免上传 API 密钥、私人对话或本机数据。

项目名「云仪」借用《云笈七签》中聆听与感知的意象。云仪自身源码采用 [MIT](LICENSE) 许可，第三方组件保留各自许可；详见 [第三方声明](apps/desktop/public/third-party/)。
