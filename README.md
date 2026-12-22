<p align="center"><img src="apps/desktop/src/design-system/icons/yunyi-mark.svg" width="60" height="60" alt="云仪折翼标志"></p>

<h1 align="center">云仪 · Yunyi</h1>

<p align="center"><strong>会主动发现值得关注的变化，也能用整个界面回答问题。</strong></p>

<p align="center">Windows x64 · 早期预览 · <a href="LICENSE">MIT</a></p>

<p align="center"><a href="#在-windows-从源码启动">从源码启动</a> · <a href="#数据与权限">数据与权限</a> · <a href="docs/PLANS.md">长期规划</a></p>

![云仪的主界面：同一界面展示当前回答和新发现提示](.github/assets/workspace.webp)

*真实界面截图；使用隔离的演示数据。*

## 云仪怎么帮你

### 它先发现

你最近在研究一个问题，有值得看的公开资料时，「发现」会浮出一张小卡，给你标题和查看入口。它不自动切走当前工作，也不发系统通知。你可以接着读，想研究时再点开来源。

> 试试持续聊一个有明确卡点的主题。有合格线索时，右上角会出现新发现；也可以说「打开发现」。

### 你接着问，界面就跟着变

简单的问题直接回答。遇到数据比较或资料阅读，同一主区可以显示图表、表格或网页；追问时可以继续看原来的内容，不用先找功能页面。比如上传 CSV 后用筛选、分组和汇总探索数据，原文件不会改动。

> 「上传销售 CSV，按地区汇总实绩，对照计划。」

### 有事交给后台

明确交办的定时任务和持续监控有独立记录。你可以查看最近运行、暂停或继续，切回问答不会停止任务。后台脚本和本地操作需要授权，普通问答不需要。

> 「持续观察系统内存，使用率超过 90% 时提醒我。」需要时再说「查看后台任务」。

## 在 Windows 从源码启动

**当前未提供可下载的 Windows 安装包。** 从源码试用需要 Windows x64、WebView2 Runtime、Node.js 22.12+、Python 3.12、Rust、Microsoft C++ Build Tools 和 Windows SDK。详见 [Tauri 构建环境](https://v2.tauri.app/start/prerequisites/)。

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

打开「设置」中的「供应商管理」，添加**你自己的模型 API 密钥**，按供应商实际支持的容量设置上下文窗口。测试连接并保存后，在「当前问答」选择默认供应商和模型。第一句可以试「把本金 1 万元、年化 5% 的 10 年增长画成折线图」。普通问答和图表无需开启本地执行权限。

按 Enter 发送，Shift+Enter 换行。用「＋」选择附件，或把图片粘贴到草稿中。说「打开历史」可以找回之前的回答。下载和导出默认放在系统下载目录的「云仪」子目录，可从结果卡定位。

## 数据与权限

- 会话、附件、生成资源与后台任务默认保存在 `%USERPROFILE%\.yunyi`。模型和任务凭据由 Windows 凭据管理器保存。当前仍是早期预览，请为重要文件和工作记录保留独立备份。
- 使用**在线服务**时，问答请求可能把指令、相关历史、记忆、图片和工具读取的内容发给所选模型。发现功能可能向模型提交兴趣摘要，并向搜索服务发送审核后的公开查询。网页预览和下载会访问对应站点。请勿提交不允许交给外部服务的资料。
- 选择**「永久授权全部功能」**后，云仪可用当前 Windows 用户的权限运行 PowerShell、跨目录读写文件。工作目录不限制访问范围。后台脚本和外部执行器也可能访问网络，委托执行器还受其自身账号和权限设置约束。
- 说「查看你的权限」可查看授权范围，说**「撤回全部授权」**并确认即可撤权，也可从托盘急停并撤权。关闭窗口后后台任务仍可运行，从托盘选择「退出」才会结束应用和本机核心。

## 开发与反馈

- [长期规划](docs/PLANS.md) · [项目架构](ARCHITECTURE.md) · [前端规范](docs/FRONTEND.md)
- [桌面测试与验收](tests/desktop/README.md) · [产品规格](openspec/specs/) · [协作约定](AGENTS.md)
- [反馈问题](https://github.com/haoaoqikf/yunyi/issues)时请带上系统版本、操作步骤和预期结果，**不要贴 API 密钥、私人会话或本机数据目录**。

项目名「云仪」借用《云笈七签》中聆听与感知的意象。云仪自身源码采用 [MIT](LICENSE) 许可，第三方组件保留各自许可。

已收录的声明包括 [shadcn/ui](apps/desktop/public/third-party/shadcn-ui-MIT.txt)、[React Flow](apps/desktop/public/third-party/react-flow-MIT.txt) 和 [elkjs](apps/desktop/public/third-party/elkjs-EPL-2.0.txt)。另见[图形库来源与版本](apps/desktop/public/third-party/flow-libraries.txt)。发布安装包前还需按实际分发内容核对声明。
