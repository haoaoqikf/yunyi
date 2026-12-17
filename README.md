<p align="center"><img src="apps/desktop/src/design-system/icons/yunyi-mark.svg" width="60" height="60" alt="云仪折翼标志"></p>

<h1 align="center">云仪 · Yunyi</h1>

<p align="center"><strong>会主动发现值得关注的变化，也能用整个界面回答问题。</strong></p>

<p align="center">Windows x64 · 早期预览 · <a href="LICENSE">MIT</a></p>

<p align="center"><a href="#在-windows-从源码启动">从源码启动</a> · <a href="docs/USAGE.md">使用手册</a> · <a href="docs/PRIVACY.md">数据与权限</a></p>

![云仪的主界面：同一界面展示当前回答和新发现提示](docs/media/workspace.webp)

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

打开「设置」，在「供应商管理」添加**你自己的模型 API 密钥**，测试连接并保存；再到「当前问答」选择默认供应商和模型。第一句可以试：「把本金 1 万元、年化 5% 的 10 年增长画成折线图。」无需开启文件或终端权限。

## 使用前了解

- 会话与工作数据默认保存在本机；使用模型、搜索或网页预览时，必要内容会发送给相应服务。云仪不是纯离线软件。
- 允许本地执行后，云仪可使用当前 Windows 用户的权限运行 PowerShell、跨目录读写。这不是沙箱；只想体验问答和图表时，无需授权。见[数据与权限说明](docs/PRIVACY.md)。
- 目前是早期预览，不建议把云仪当成重要文件或工作记录的唯一存放位置。正式的 Windows 安装包将单独发布。

## 开发与反馈

- [使用手册](docs/USAGE.md) · [项目架构](ARCHITECTURE.md) · [前端规范](docs/FRONTEND.md)
- [桌面测试与验收](tests/desktop/README.md) · [产品规格](openspec/specs/) · [第三方组件](docs/THIRD-PARTY.md)
- [反馈问题](https://github.com/haoaoqikf/yunyi/issues)时请带上系统版本、操作步骤和预期结果，**不要贴 API 密钥、私人会话或本机数据目录**。

项目名「云仪」借用《云笈七签》中聆听与感知的意象。云仪自身源码采用 [MIT](LICENSE) 许可，第三方组件保留各自许可。
