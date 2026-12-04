# 云仪（yunyi）

yunyi 是一个以主动感知为核心的个人 AI 助理。它持续感知用户授权的数据源，结合用户的目标和正在推进的事项，判断哪些变化值得关注、何时提醒以及如何继续跟进，减少反复查看和决策的负担。

云仪以用户的生活和正在推进的事项为中心，由产品承担技术复杂性，让用户少操心、少操作、少遗漏。用户始终在同一条连续对话里提问、追问和跟进事项。

项目中文名「云仪」（yún yí）取自道教典籍《云笈七签》卷五十记载的一位耳神。这个名字借用聆听与感知的意象，寓意安静地感知变化、理解用户，并在恰当时机提醒。[古籍原文](https://www.shidianguji.com/book/HY1734/chapter/1knx0s5ltqbz9)

Windows 首版正在实施。桌面应用、Python 核心和共享协议已建立。

- [架构文档](ARCHITECTURE.md)记录运行时分层、模块职责、跨进程通信和共享协议。
- [前端规范](docs/FRONTEND.md)记录桌面界面的设计、布局、视觉、交互与工程约定。
- [实施计划](docs/PLANS.md)记录首版范围、实施顺序和评估指标。
- [OpenSpec 主规格](openspec/specs/)记录现行功能要求，[变更目录](openspec/changes/)保留提案、设计和任务。
- [协作约定](AGENTS.md)说明开发、验证与交付方式。

## 在 Windows 开发机启动

准备 x64 Windows、Node.js 22.12 或更高版本、Python 3.12、Rust、Microsoft C++ Build Tools 和 Windows SDK。在仓库根目录运行以下 PowerShell 命令。核心与图标在本地生成，随 Tauri 安装包分发。[Tauri 构建环境](https://v2.tauri.app/start/prerequisites/)

```powershell
python -m venv .venv
.venv/Scripts/python -m pip install -c packages/core/requirements-dev.txt -e "packages/core[dev]"
npm ci
.venv/Scripts/python scripts/prepare-desktop.py
npm run desktop
```

`npm run dev` 可单独开发界面，`.venv/Scripts/python -m yunyi_core --data-dir <目录>` 可单独启动逐行 JSON 核心。`npm run bundle` 构建 Windows NSIS 安装包。退出窗口后从托盘打开，选择托盘菜单中的「退出」可结束核心进程。

## 配置和使用

每个模型可单独配置上下文窗口，默认 256K（262144 Token）。实际窗口较小的兼容模型需在设置中填写对应容量。

1. 在「设置」中添加问答供应商，可选 DeepSeek 官方、阿里云百炼、火山引擎、OpenCode Go 或自定义。配置密钥和模型后可测试连接并保存，再到「当前问答」选择供应商与默认模型。每个模型独立填写上下文窗口，默认 256 K，单位可切换至 M。
   「设置」只保留模型配置和外观，其余配置直接说：
   - 「以后的本地文件都放在 `D:\notes` 里处理」配置本地工作目录。文件工具在该目录内工作。没配置时，可在当前 Windows 用户主目录内读取文件，也可直接查询本机配置。通用 PowerShell 命令在配置的工作目录启动，并以当前 Windows 用户权限运行。
   - 「把这件事交给 Claude」之前，说一次独立 ACP 适配器的可执行文件位置。
   - 「你现在记住我哪些偏好」可以查看、纠正和停用记忆，每条都能定位到来源消息；「请记住：我偏好简短的周报」直接保存。
2. 云仪打开后接上原对话。右上角「设置」可切换浅色、深色或跟随系统，返回时保留当前位置和草稿。在对话框按 Enter 发送，Shift+Enter 换行。想换主题可以直接说「换个话题，教我 RC 充电」，之后说「回到之前的弹簧实验」即可继续。文字、表格行、步骤和采样点随模型回答陆续呈现。可以直接排序、展开步骤或点选曲线，再追问「第二个点的电压是多少」。需要观察参数变化时，可要求在原回复里调整参数并对照读数和图表。对话支持直接粘贴截图或选择图片发送；当前模型明确不支持图片时会说明并保留原图，切换模型后可在原问题重试。回答里的图片和视频可直接观看，文档、代码、PDF 和生成网页的入口会显示在原消息下方，点开后出现在右侧，关闭后可再次打开。
3. 在对话中说「每天上午 9 点整理一份科技简报」或「持续观察这个事项，有变化就通知我」。云仪在本机数据目录中生成独立脚本，复用「永久授权全部功能」后直接登记和运行。需要登录的数据源可单独配置任务凭据。可说「查看后台任务」「暂停这项任务」或「立即运行一次」。
4. 直接说「读一下这个目录的说明并总结」「把结论保存成新笔记」「把这些旧稿移到回收站」或「执行这条命令看看结果」，云仪会调用本地工具完成；首次执行时，原对话提供「永久授权全部功能」和「取消任务」。说「查看你的权限」可查看范围或撤回全部；托盘也可急停并撤权。执行面板在原问题下方显示进度，可以展开查看步骤，也可以停止任务。
5. 复杂任务可以直接说「把这件事交给 Claude」。确认工作目录后，云仪依据全局授权启动委托。Claude Code 继续使用自己的权限配置，原对话会展示执行器提供的选项。可随时取消委托。

个人数据默认保存在 `%USERPROFILE%\.yunyi`，包含数据库、对话资源、后台任务和启动预览。WebView2 数据保存在 `%LOCALAPPDATA%\app.yunyi.desktop.webview`。开发验收时可将 `YUNYI_DATA_DIR` 指向独立的绝对路径。独立启动核心时，`--data-dir` 优先于环境变量。每个数据库有自己的凭据标识，问答和任务凭据保存于 Windows 凭据管理器。运行核心与界面测试使用 `.venv/Scripts/python -m pytest packages/core/tests` 和 `npm test`。

## 文件落点与授权

- 「做个网页给我看」会直接生成对话产物并从原消息打开预览。单文件和带同目录文本素材的网页都不要求先配工作目录；新版不覆盖旧消息中的版本。
- 「下载」和「导出」默认写入系统下载目录的「云仪」子目录。结果卡可定位，重名会编号。可以在对话里配置独立的默认下载目录；用户指定的已授权项目目录优先。导出失败时资源仍可在原消息回看。
- 已授予的全局能力不会因常规文件操作再弹批准卡。现有项目范围、显式撤权、外部执行器自身权限照旧。邮件发送与支付目前只是核心确认机制和假服务验收，未接入真实服务。

## 资源预览回归验证

安装前端和 Python 核心依赖后，运行 `npm run build` 和 `npm run test:e2e:resources`。可用 `YUNYI_TEST_PYTHON` 指定虚拟环境的 Python，用 `YUNYI_TEST_CHROMIUM` 指定 Chromium；未指定浏览器时可先执行 `npx playwright-core install chromium --only-shell`。

这组测试使用构建产物、Chromium、独立 SQLite 数据和真实 Python 资源接口，覆盖正文与文件卡、页码与缩放、网页切换与恢复、已保存版本和失败重试。它不调用真实模型。Windows 安装版的 WebView2 与 Tauri 通信仍用 `scripts/verify-resources.cjs` 验收。

## 使用 OpenSpec

仓库使用 OpenSpec 的 `spec-driven` 工作流，项目语言和上下文见[配置文件](openspec/config.yaml)。在新开发机上可用 `npm install -g @fission-ai/openspec@1.11.0` 安装与本仓库初始化时一致的 CLI。

在仓库根目录运行以下命令，可查看进行中的变更并校验全部规格与变更。

```sh
openspec list
openspec validate --all --strict
```

在 Codex 中打开本仓库后，可用 `$openspec-propose` 起草变更提案。`openspec/changes/` 保存提案、设计和任务，`openspec/specs/` 保存归档后生效的规格。
