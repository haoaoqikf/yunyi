<p align="center"><img src="apps/desktop/src/design-system/icons/yunyi-mark.svg" width="60" height="60" alt="云仪折翼标志"></p>

<h1 align="center">云仪 · Yunyi</h1>

<p align="center"><strong>会主动发现值得关注的变化，也会把答案排成可交互的界面。</strong></p>
<p align="center">Windows x64 · 早期预览 · <a href="LICENSE">MIT</a></p>
<p align="center"><a href="#在-windows-从源码启动">从源码试用</a> · <a href="docs/USAGE.md">使用手册</a> · <a href="https://github.com/haoaoqikf/yunyi/issues">反馈问题</a></p>

![云仪的完整界面：统一纵轴的两张营收柱状图，左侧选中 Q2 并展开了明细](docs/media/workspace.webp)

*程序实际运行截图，使用隔离的演示数据。*

## 三件可以试的事

### 让答案变成可操作的图文

> 「只用这组示例，比较甲乙两家公司的季度营收：甲 10、20、30 亿元，乙 60、80、100 亿元。画两张图，宽屏并排。」

结论、图表、说明和数据明细出现在同一个回答里。符合条件的对照图共用刻度；窗口变窄后按原顺序上下排，选中值和展开的明细仍在。也可以上传 CSV，继续筛选、分组或核对原表。

<details>
<summary>看同一份回答缩到窄窗</summary>

![同一份报告在窄窗中上下排列，仍选中左图 Q2，展开明细](docs/media/workspace-narrow.webp)

</details>

### 让值得看的变化自己浮出来

> 「我在研究浏览器布局兼容性，想了解近期哪些公开变化值得跟进。」

云仪会结合当前研究从公开来源寻找线索。有值得看的内容时，用小卡提示；点开可查看来源、了解为什么相关，或继续深入研究。要回看时，可以说「打开发现」。

![发现列表：一条来自示例官方博客的公开变化，带依据、来源及日期](docs/media/discovery.webp)

### 把需要反复盯的事交给后台

> 「持续观察系统内存，使用率超过 90% 时提醒我。」

明确交办的监控和定时任务有自己的运行记录。说「查看后台任务」就能看结果、暂停或继续；退出任务界面后，任务仍按计划运行。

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

## 试用前了解

- 会话和工作数据默认保存在本机。使用模型、搜索或网页预览时，必要内容会发送给相应服务。[数据与权限](docs/PRIVACY.md)
- 普通问答和图表无需开启文件或终端授权。开启本地执行后，PowerShell 和文件操作沿用当前 Windows 用户权限，工作目录不会限制执行权限。
- 这是早期预览。请保留重要文件的独立备份；当前没有可下载的 Windows 安装包。

## 开发与反馈

- [项目架构](ARCHITECTURE.md) · [前端规范](docs/FRONTEND.md) · [产品规格](openspec/specs/) · [第三方许可](docs/THIRD-PARTY.md)
- [提交改动与反馈问题](CONTRIBUTING.md) · [桌面测试与验收](tests/desktop/README.md) · [检索性能验证方法](experiments/web/README.md)

项目名「云仪」借用《云笈七签》中聆听与感知的意象。云仪自己的源码采用 [MIT](LICENSE) 许可，第三方组件保留各自许可。
