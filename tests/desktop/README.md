# 桌面业务验收

测试只在本地运行。向 GitHub 推送代码不会启动测试。日常核心回归、浏览器桥接验证、Windows 安装版验收各自有入口。测试从用户输入、资源卡点击等业务入口开始，不以组件内部状态代替结果。

| 入口 | 实际覆盖 | 已替换的边界 |
| --- | --- | --- |
| `npm run test:e2e:core` | Windows 上真实核心子进程、逐行协议和 SQLite | 本机假模型等外部服务 |
| `npm run test:e2e:browser` | Chromium + 真实构建产物 + 核心，默认运行全部常规场景，专项图表组按需指定 | Tauri 传输、测试专用外部输入及系统目录定位 |
| `npm run test:e2e:desktop -- delivery` | Windows 测试安装版 + 真实 Tauri IPC、WebView2、核心、目录定位调用 | 模型、文件 HTTP 服务及测试目录，不接触日常凭据 |

日常改动先运行 `python -m pytest packages/core/tests --ignore=packages/core/tests/e2e` 和 `npm test`。核心测试默认使用系统临时目录，后台脚本需要位于 Git 仓库外。Windows 核心子进程和安装版验收分别按表中入口执行。

## 前端分块检查

在仓库根目录运行 `npm run test:bundle -w @yunyi/desktop`。检查 Android 前端时在命令后追加 `-- android`。[检查脚本](../../apps/desktop/scripts/check-bundle.mjs) 在内存中执行 Vite 构建，沿入口的静态引用统计 JavaScript 字节数和各分块 gzip 大小之和。统计不含样式、动态入口和独立 Worker 文件。任意应用 JS 分块超过 500 kB，或回答正文、资源面板、Markdown、图表、PDF 和流程图库被同步引入时，检查失败。

## 浏览器验证

构建后可用 `node --test tests/desktop/support/desktop-assets.test.cjs` 核对桌面验收的静态资源入口。运行 `npm run test:e2e:browser -- --list` 查看默认场景和额外场景。省略场景名会按列表顺序运行整个默认集合。真实模型验收使用下文的独立入口。

二维构图回归：`YUNYI_BALANCE_LAYOUT=1 node tests/desktop/support/delivery-browser.cjs visual-workspace`，覆盖显式横排、隐式横排、网格、等权对照、整页图文；`YUNYI_VISUAL_CASE=layout-balance-live` 使用真实模型入口和离线合成数据。`YUNYI_VISUAL_EVIDENCE` 指定截图目录；Windows WebView2 与 Android 原生运行仍须单独核验。

整页空间验收可在 PowerShell 中设置 `$env:YUNYI_CHAPTER_PAGE="1"` 后执行 `node tests/desktop/support/delivery-browser.cjs visual-workspace`，结束后执行 `Remove-Item Env:YUNYI_CHAPTER_PAGE`。该用例通过隔离核心和受控供应商交付客流数据，核对同级章节随容器换行、密集图独行、图卡占比、图文归属和明细状态。

视觉语义验收可设置 `YUNYI_VISUAL_SEMANTICS=1` 后运行同一 Chromium 入口。模拟供应商同时验证三种材质、章标题归属、图注位置、主题及 445/1024/1707 窗宽下的明细保留；真实测试使用既有 `visual-live` 入口及隔离数据，选择 `YUNYI_VISUAL_CASE=default-answer-page-live`、`YUNYI_VISUAL_SEMANTICS=1` 和 `YUNYI_SEMANTICS_CASE=pressure|recovery|compare|simple`。

共用文字样式验收：`YUNYI_TEXT_AXES=1` 下运行 `visual-workspace`，验证两种结果的字号、字重、单位、明暗、高对比和三种窗宽。真实模型走 `visual-live`、`YUNYI_VISUAL_CASE=default-answer-page-live` 和 `YUNYI_TEXT_AXES_CASE=answer|panel`。

先安装仓库依赖并运行 `npm run build`。用 `YUNYI_TEST_PYTHON` 指向已装核心依赖的 Python，用 `YUNYI_TEST_CHROMIUM` 指向 Chromium，或者先执行 `npx playwright-core install chromium --only-shell`。可按需运行 `npm run test:e2e:browser -- delivery`、`-- resources` 或 `-- suggestions`。观察场景从对话查内存入手，走真实核心和脚本登记、异常投递、恢复、暂停；使用受控内存读数，Linux 以夹具替代 Windows PowerShell。若系统 Chromium 只有启动脚本，先用真实可执行文件运行 `--version` 核对，再用 `YUNYI_TEST_CHROMIUM` 指向该文件，不需要改系统安装。 在本地 Windows 用 `npm run test:e2e:core` 验证实际 PowerShell 和核心协议，不依赖 WebView2。

柱状图设计验证：`npm run test:e2e -- browser bars` 检查八种场景，单独检查全缺失空态。真实对话管道与核心处理受控工具输出，Chromium 读取实际绘制后的标记、图表明细和键盘反馈。设置 `YUNYI_BAR_EVIDENCE` 可逐场景保存截图。将本地环境变量 `YUNYI_VISUAL_CASE` 设为 `native-bar` 可单独复验真实模型；截图不替代 Windows WebView2 验收。

### 本地回归入口

在仓库根目录运行 `npm test` 做界面回归。完成上述构建和环境准备后，用 `npm run test:e2e:browser -- <入口>` 逐组运行。界面要求见[前端规范](../../docs/FRONTEND.md)。临时截图、日志和验收报告统一放在 `.cache/` 或系统临时目录。

| 场景 | 回归入口 | 主要核对项 |
| --- | --- | --- |
| 阅读与报告 | `reading-polish`、`business-shell`、`clipboard`、`composition`、`visual-workspace` | 正文、图与解释的位置、宽窄重排、阅读锚点、长表排序与键盘操作 |
| 启动、生成与任务 | `startup-scene`、`progress`、`progressive`、`parallel-chat`、`workbench` | 可读流式结果、进度不推移输入、成功或失败回执、草稿和任务恢复 |
| 发现、资料与主区调度 | `discovery`、`suggestions`、`resources`、`global-surface` | 发现浮卡不抢焦、研究草稿交接与提交/取消、临时预览及明示并排、返回恢复焦点 |
| 设置和授权 | `delivery`、`release-review`、`approved-design` | 表单、确认与取消、保存和错误重试 |
| 图形与业务组合 | `flow-design`、`matrix-data`、`matrix-engineering`、`matrix-interaction`、`supply-review` | 真实画布、缺值、单位、分组、联动、窄窗与键盘行为 |

设置与授权场景还需在 1024×640 和 390px 窄窗检查供应商菜单的键盘操作、关闭后焦点回到触发按钮、必填错误的播报及定位。一次性提醒检查同一请求去重、取消、停止当次运行、按约定投递与成功后停止调度。

整页图文分配：设置 `YUNYI_REPORT_BALANCE=1` 后运行 `npm run test:e2e:browser -- visual-workspace`，以同一分支图检查短图注、完整侧栏、独立卡和同一主题内的共享卡，并验证连续正文保持单列。实际模型复测用 `YUNYI_VISUAL_CASE=report-balance-live` 走真实供应商的视觉验收入口，`YUNYI_BALANCE_MODE` 可选 `caption` 或 `cards`。

默认整页回答：将 `YUNYI_DEFAULT_CONTROL` 分别设为 `model`、`fallback`、`mixed`，同时设置 `YUNYI_DEFAULT_PAGE_BASELINE=1`，然后运行 `npm run test:e2e:browser -- visual-workspace`。通过真实核心和构建产物检查同一份离线八节点七连线流程图、七节正文、精确来源、宽窄顺序、重开及无额外请求；另用七个同级主题检查 3/2/1/3 列及卡片身份。设置 `YUNYI_DEFAULT_PAGE_STREAM=1` 运行受控流式场景。以上是 Chromium 搭配隔离输入的验证，不替代真实供应商或 Windows WebView2 验收。

### 组合验收矩阵

`matrix-data`、`matrix-engineering` 和 `matrix-interaction` 分别覆盖 D、E、I 三组，每组六例。编号用于定位样例和截图，不限制产品可用的组合。用真实对话入口核对持久化后的回答和操作结果。

| 编号 | 场景 | 看什么 |
| --- | --- | --- |
| D01 | 指标＋趋势 | 先给带单位的关键读数，正文与趋势对齐 |
| D02 | 多图对照 | 同一分类顺序，单位说明清楚，宽屏并列合理，窄窗按顺序堆叠 |
| D03 | 同画布柱线组合 | 不拆成两张图，同单位系列可在数据中分别核对 |
| D04 | 构成图＋明细表 | 分类、配色和数值对应，明细有标题且能排序 |
| D05 | 分布／热力＋异常说明 | 频数、矩阵维度与异常口径不互相替代，坐标名称不被画布裁切 |
| D06 | 统计图＋阶段时间线 | 数值变化与事件纪要读起来有连贯顺序 |
| E01 | 流程图＋步骤 | 分支和回路可读，操作清单能独立折叠，文字结构按需展开 |
| E02 | 架构图＋请求流程 | 分清组件归属和单次请求顺序，自然表达请求两种图不用指定内部组件 |
| E03 | 状态图＋时序图 | 状态转换和参与者消息分别核对，终态和时间顺序明确 |
| E04 | 甘特图＋里程碑 | 日期、依赖、进度百分比和关键事件各有位置 |
| E05 | ER 图＋字段表 | 主外键、关系基数与排序后的业务字典一致 |
| E06 | 流程图＋转化漏斗 | 阶段名称对应，流程分支与漏斗原始人数各自清晰 |
| I01 | 单参数＋一张图 | 键盘调整参数，图及底层可读明细即时用同一结果刷新 |
| I02 | 多参数＋多图及指标 | 输入有界，共享状态的图形和读数同时更新 |
| I03 | 图表选点＋追问 | 选点可见，追问携带实际选中的数据项 |
| I04 | 表格排序选行＋追问 | 排序后的目标行仍能通过键盘选中并携带到下一问 |
| I05 | 时间线选阶段＋追问 | 仅一项标记选中，后续提问使用当前项 |
| I06 | 正文＋静态图＋工程图＋可调面板 | 文图顺序不乱，状态在主区展开和返回时保持，同一组不重复挂载 |

将 `YUNYI_CHAT_LAYOUT_EVIDENCE` 指向证据目录，按编号复核 1440×1040 浅色和 390×845 深色截图。D04 另查 960px 下的排序、单位和长说明。D02 与 I02 分别核对独立纵轴的量程和调参后的读数。工程图应核对节点、边和文字结构。选中数据项与共享参数触发的重算需分别验证。

### 单图验收

单图场景按 `solo-charts-cartesian`、`solo-charts-distribution`、`solo-charts-engineering` 分组。用 `YUNYI_SOLO_CHART_EVIDENCE` 保存 21 种图形的宽窗、窄窗、展开与交互截图。逐图检查数据或文字结构、键盘操作和关闭后焦点回到触发按钮。重点核对非等距坐标、分箱边界、零值与缺值、隐藏图例后的比例、流向及工程图的依赖关系。

### 双图配对

21 种图形允许同类配对、忽略排列顺序，得到 P001–P231。分别运行 `pairs-statistical`（120 对）、`pairs-mixed`（90 对）和 `pairs-engineering`（21 对）。每对检查宽窗浅色、窄窗深色和主区展开，共 693 个状态。核对实绘标签边界、重排与滚动、两图各自的数据或结构入口、展开复用实例及收起后恢复焦点。按原尺寸复核画面，尤其注意 Canvas 文字、散点末端刻度、关系图箭头和矩形树标签对比度。

用 `YUNYI_PAIR_EVIDENCE` 收集审计 JSON 和截图，`YUNYI_PAIR_OFFSET` 与 `YUNYI_PAIR_LIMIT` 可分段复验，`YUNYI_PAIR_KINDS=relation,treemap` 可筛选指定图种。运行 `node tests/desktop/support/pair-report.cjs <证据目录> <CSV文件>` 检查缺项与重复。

复跑桑基图交叉流带时，在本地浏览器环境设置 `YUNYI_PAIR_CROSSING_SANKEY=1`、`YUNYI_PAIR_OFFSET=26`、`YUNYI_PAIR_LIMIT=1`，运行 `npm run test:e2e:browser -- pairs-statistical`。该样例独立检查真实绘制的边线、四条起讫点和流量，以及键盘选中，不替换默认的组合数据。

### 业务场景验收

各组使用隔离数据库、合成材料和受控服务。核对版本、原始依据、下载内容及重启恢复，避免向外部系统写入、发送通知或重复执行。仅实际观察到的步骤记为通过，单独标注部分覆盖、未验和失败。

| 浏览器入口 | 核对重点 |
| --- | --- |
| `finance-review` | 同名供应商、重复流水、跨账户同号隔离，核对 ¥1,000 差额及调整后的同版依据与导出。 |
| `inspection-review` | 同名 PDF、图片证据、读取失败重试及纠正归属后 5 项待整改、2 项待复验、1 项证据不足。 |
| `school-review` | 12 场中 11 场可排、1 场待协调。重复停用事件只入队一次，采纳后仅调整 C11，通知只生成草稿。 |
| `supply-review` | 原件冻结、审批页定位、共享库存不重复分配。排除替代料和延期到货后缺口由 A50/B60 变为 A120/B60，拒绝迟到旧结果。 |
| `release-review`、`parallel-chat` | 三项独立任务分别停止或恢复，图表修复不重复生成文件，保留 PDF 第 8 页、125% 缩放及草稿。 |
| `ceo-review` | 核对并行事项、来源版本与修订。CSV 提醒只匹配当前筛选范围内完全相同的项目和批次标识，拒绝重复或缺失标记，不更改聚合和导出。 |
| `rail-review`、`city-review`、`ai-research-review` | 核对证据定位、错误版本隔离、晚到结果和历史恢复。独立核算不计为界面通过，合成场景不证明真实外部系统已接入。 |

财务、装修和缺料场景可分别用 Python 运行 `tests/desktop/support/` 下的 `finance-check.py`、`inspection-check.py` 和 `supply-check.py` 核对核心行为。排课场景运行 `python -m pytest packages/core/tests/e2e/test_e2e_school_review.py`。研究和城市演练可用 [研究台账脚本](support/ai-acceptance-ledger.py)和[城市台账脚本](support/city-acceptance-ledger.py)汇总本地回执。

### 户型与现场证据验收数据

这是一套测试适配器，不是云仪的装修功能或现场结论。它使用确定性的 JSON 描述和真实格式的合成 PDF / PNG，验证通用工作台、区域定位、原件预览、重试、纠正和恢复。未使用模型猜测照片房间，也未把模型回复作为验收事实。

- 两份原始图纸都叫 `plan.pdf`，通过 R1/R2、批准状态和 SHA-256 选择。示意图几何由输入清单提供，不声称从任意 PDF 自动识别户型。
- 初查照片通过明确的 SHA、问题标识和房间标识关联；同一 SHA 的重复照片计一次。未定位或冲突照片不会填上猜测的房间。
- 将 P1 归属从主卫改到次卫后追加关联 Q1 和 Q6 的两张复验照片，得到 5 项待整改、2 项待复验、1 项证据不足。没有自动验收通过或联系施工方。
- 浏览器控制故障只使首次图纸读取失败；重试复用已经计算的照片和条款，原文件保持不变。程序重启后仍可恢复同一图纸和已选问题。

复跑：`npm run test:e2e:browser -- inspection-review`。独立数据校验：`PYTHONPATH=packages/core/src python tests/desktop/support/inspection-check.py`（使用已安装项目依赖的解释器）。

## 真实模型视觉验收

云仪改动验收须区分本地夹具、实际模型链路和原生客户端。用已经保存的供应商凭据通过安全入口运行相关真实模型用例；不用 GitHub Actions，不在终端输出或临时明文文件保存密钥。只调用接口成功不算端到端通过。受影响的原生客户端也应复测；未接入的设备明确列为未验证，不用 Chromium 窗口尺寸替代 Windows WebView2。

设置 `YUNYI_VISUAL_CASE=discovery-live` 可从生产构建的输入框提交公开研究问题，走真实 DeepSeek、真实公网搜索与取证、精排、SQLite 和发现面板。测试要求卡片证据能和本次探索结果对应，宽窄窗口都能查看，并验证应用发出打开原始来源的宿主请求。真实公网无结果、网络故障或排序未交付证据均不判通过。该用例用 Chromium，宿主请求走测试桥接，不代表 Windows 原生 WebView2 已复测。

`npm run test:e2e:visual:live` 使用真实的 OpenCode Go（`deepseek-v4.1-flash`）、真实核心、生产构建与 Chromium；仅替换桌面宿主传输及测试凭据来源。需要 `OPENCODE_GO_API_KEY`；无密钥直接失败，不回落到假模型。设置 `YUNYI_VISUAL_EVIDENCE` 可在本地保存各题目的截图。天气使用固定预报，不访问天气网站；复利检查滑杆同时改变图形和读数；明确路径场景用两种自然问法读取隔离目录中的随机项目名，并通过工具记录确认真正执行了读取。

默认整页编排真实模型矩阵：设置 `YUNYI_VISUAL_CASE=default-answer-page-live`，再运行 `npm run test:e2e:visual:live`。分别设置 `YUNYI_DEFAULT_MODE=simple|text|rich` 和 `YUNYI_DEFAULT_CASE=0|1|2`，各题从独立会话发出，无布局提示。短答不能生成空布局；纯文字多主题和图文题须由模型同轮给计划，并在实际宽窗出现横向并排。界面记录各区编排来源、首段耗时和请求计数；降级仍显示完整内容，但不计为模型独立编排通过。用 `YUNYI_DEFAULT_EVIDENCE` 指向一个已创建的目录采集宽中窄窗截图。

## Windows 安装版验收

在已装 Windows C++ 构建工具、Rust、WebView2 和 Node 的环境中：

```powershell
python -m venv .venv
$env:YUNYI_TEST_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
& $env:YUNYI_TEST_PYTHON -m pip install -c packages/core/requirements-dev.txt -e "packages/core[dev]"
npm ci
& $env:YUNYI_TEST_PYTHON scripts/prepare-desktop.py
npm run tauri -w @yunyi/desktop -- build --config src-tauri/tauri.e2e.conf.json --bundles nsis
$env:YUNYI_E2E_INSTALLER = (Get-ChildItem apps/desktop/src-tauri/target -Recurse -Filter "云仪 E2E_*-setup.exe" | Select-Object -First 1).FullName
npm run test:e2e:desktop -- delivery
```

交付场景从空白会话出发：生成并操作网页、下载两个同名且内容不同的 PDF、检查两个文件都保留、从结果卡请求打开正确目录、确认没有多余工作目录或全局授权卡，重启后再回看。项目专用的测试核心只安装到临时测试目录，不进入正式包。它从本机假服务器读取文件，Windows 场景调用真实系统定位；浏览器场景只检查传给系统入口的路径。失败截图保留在隔离的证据目录。

`resources`、`views`、`surfaces`、`modal`、`config` 仍可通过同一个 Windows 入口单独运行。真实供应商与 ACP 发布前验收见 [experiments](../../experiments/README.md)。

真实视觉验收失败时，日志仅保留 HTTP 请求阶段和响应状态码、异常类型及资源计数。
`saved` 是运行已登记的资源数，`inline` 是其中标为内嵌的资源数，`linked` 是已挂到消息的资源数。
这些字段用来区分模型、产物及渲染环节，不打印模型正文、工具参数、请求头或凭据。

浏览器分组 `progress` 验证首段文字、网页抢先可用、等待与停止；`progressive`
验证图表、滑杆和说明边到边渲染、交互状态衔接。两组使用可控节奏的 HTTP 模型夹具，
不能替代本地运行的 OpenCode Go 普通问答、结构化面板、勾股与杠杆真实供应商验收。


### 归档后待复验项

历史变更已移出活动目录。下列项目仍待按实际环境复验；归档保留原始未勾选项，不计作通过。

| 历史变更 | 待复验 |
| --- | --- |
| [联网与发现批处理](../../openspec/changes/archive/2026-12-21-batch-public-web/tasks.md) | 可访问公网的环境里，复验此前 DNS 失败的通用多站正文。 |
| [单窗口会话](../../openspec/changes/archive/2026-12-21-compose-desktop-window/tasks.md) | 同一套界面在 Windows 安装版走真实模型，核对预览、焦点和草稿。 |
| [OpenUI 通用组件](../../openspec/changes/archive/2026-12-21-evaluate-openui-prebuilt/tasks.md) | 以真实模型和 Windows 安装版复核原对话、交互状态和能力边界。 |
| [流程图与复制](../../openspec/changes/archive/2026-12-21-polish-flow-and-copy/tasks.md) | 在 Windows 安装版核对 WebView2 菜单、系统剪贴板及预览。 |
| [项目发现与提醒](../../openspec/changes/archive/2026-12-21-project-discovery/tasks.md) | 在 Windows 安装版核对托盘后台运行，以及点击系统通知返回原消息。 |
| [共用视觉体系](../../openspec/changes/archive/2026-12-21-refine-shared-visual-system/tasks.md) | 复核 54 项业务的两种适用状态及 231 对图形的终版原尺寸；记录真实模型和 Windows 安装版结果。 |
| [结构化图形流式输出](../../openspec/changes/archive/2026-12-21-stream-inline-flow/tasks.md) | 用真实供应商重跑原始提问及独立分支题，检查实际逐步绘图。 |
| [桌面共用布局与控件](../../openspec/changes/archive/2026-12-21-unify-desktop-frontend-foundation/tasks.md) | 逐场景人工审查原尺寸，并独立跑 Windows 高对比度、输入法和 WebView2。 |
| [shadcn 控件统一](../../openspec/changes/archive/2026-12-21-unify-shadcn-desktop-controls/tasks.md) | 逐业务、逐组合人工复核原尺寸，单独记录 Windows 安装版。 |

### 桌面视觉基准

`npm run test:e2e -- browser approved-design` 从真实核心加载确定性复利资料，验证双系列项的期末差额、后十年贡献、键盘读数、深色窄窗以及历史恢复。设定 `YUNYI_CHAT_LAYOUT_EVIDENCE` 可输出 1440×1040 界面实跑图。模型供应商与 Windows 安装版分别验收，不能由该场景替代。

### 网页和本地目标分流
- 真实模型工作流的 `workspace-web` 先走截图原句，再处理「官方网页 + 独立本地测试文件」；同时核对 SQLite 中成功的工具记录和临时文件随机标题，不能以模型自述替代。
- 资源预览验收同时检查图表选中项、PDF 页码、展开与收起、返回后的焦点与草稿。原生 Windows 运行单独记录。

### 动态发现与原生品牌
- `node tests/desktop/run.cjs browser discovery-value` 用实际发现卡、真实 Python 核心和受控 RSS/HTTP 模型对照同一批候选：默认发现无关键词内容，不依赖执行授权，校验缓存、晚到结果、空判断、供应商错误时不推普通资讯、忽略和重启。未使用真实外部模型。
- `PYTHONPATH=packages/core/src python tests/desktop/support/discovery-explore-check.py` 用真实核心和 Pydantic AI 工具回合验收主动探索。模型 HTTP 与公网响应受控，覆盖未选模型的本地回退、自动探索、模型切换、满栏暂存、逐条补位、去重、隐私、拒绝编造证据、切题、两小时兜底和重启；同时检查持续兴趣跨普通换题的保留和过期、单次问答不触发探索、搜索超时后退避并恢复入栏。 含 GDP 查询完整出站、旧空缓存不生效、查询被拦截不发公网请求、官方页 403 后同轮换源以及带完整证据的官方数据入栏。
- `node tests/desktop/run.cjs browser discovery` 用独立数据库、生产前端、真实核心、受控 RSS 与模型响应，校验非仓库变化、泛词不误触发、主题切换、来源去重、发现清空与焦点、无通知、草稿保护、失败不计使用、成功后重启不再推荐。设置 `YUNYI_CHAT_LAYOUT_EVIDENCE` 可保存正常与窄窗截图。
- 安装版仍要核对 Windows 标题只出现一次，以及最小化、最大化、拖动、贴靠、托盘和任务栏的真实呈现。普通发现只出现在入口；已明确启用的观察，另用原生环境检查通知和返回同一消息。

### 流程图与复制样板
- `npm run test:e2e -- browser flow-design`：与同一份中文分支流程对照，检查布局稳定性、文字和走线、窄窗、深色与主区展开。设 `YUNYI_CHAT_LAYOUT_EVIDENCE` 保存截图。
- `npm run test:e2e -- browser clipboard`：真实 Chromium 剪贴板复制后粘贴核对，覆盖右键菜单、两种消息、快捷键及复制成功时提问时间不移位。
- `npm run test:e2e -- browser intent-composition`：同一图表和数据节点的并排、上下、窄窗退化与迟到建议。输出按钮实际可用后的延迟、模型提案到本地生效及全链路，`YUNYI_STAGE2_SLOW_TIMELINE=1` 可重现整页读回阻塞。
- `npm run test:e2e -- browser intent-workspace`：比较当前读屏、连续记录、CSV 原位更新、自然语义查看证据、PDF 返回和迟到结果。输出各关键路径耗时；同一受控夹具可用基准生产构建对照。
- `npm run test:e2e -- browser scroll-performance`：隔离数据库的百条历史、内嵌图表和真实流式事件结合，检查滚动测量次数、无字行命中及防止自动贴底；计数不是 Windows 实机帧率。
- `npm run test:e2e -- browser reading-polish`：用长回答来回缩放视口，检查最新答复贴底、历史段落不跳位。原生最大化和还原仍须由 Windows 安装版验收。
- Windows 安装版交付验收已把复制并入 `delivery`，另有 `npm run test:e2e:desktop -- flow-design`。需要原生 WebView2；浏览器分组不能替代原生菜单验收。

### 全局界面调度
- `npm run test:e2e -- browser global-surface` 走生产前端、真实 Python 核心与隔离 SQLite，用受控模型和 RSS 覆盖八类业务场景：显式位置、预览状态、确认与发现冲突、迟到响应、发现去重、批准边界、重连和窄窗键盘。
- `npm run test:e2e:desktop -- global-surface` 在 Windows 测试安装版复验 PDF、可信确认和窄窗焦点；独立的 `surface-expand` 真模型组用两种自然问题检查实际生成与主区展开。两组必须分别记录实跑结果。

### 并发回答与临时工作台
- `npm run test:e2e -- browser parallel-chat` 以受控 HTTP 模型验证两个独立任务产生真实流、断线恢复、单条停止与部分结果。
- `npm run test:e2e -- browser workbench` 用受控来源响应穿过实际数据解析、SQLite、增量发布与前端；验证并行取数、先操作后完整结果、控件/自然语言共用版本、收起和重开。这个入口不代表真实外部 API 延迟、真实模型或 Windows WebView2。

### 业务场景证据

`npm run test:e2e -- browser business-shell` 从真实的历史、输入框、任务工具和配置卡入口验收历史分页与定位、图片粘贴及发送、任务总览和目录配置。模型是隔离 HTTP 夹具，操作写入测试用 SQLite；Windows 通知点击和真实模型能力不在该命令覆盖内。

设置 `YUNYI_BUSINESS_EVIDENCE` 时，分组场景在明确的中间状态截图并写入 `observations.jsonl`，用于按场景编号人工检查。截图、自动断言和设计验收分别记录。资源组的视频测试使用本地 ffmpeg 的 VP9 编码器；缺少时会明确跳过视频项，不视为通过。


### 意图界面整体验收

- 默认检查当前问答，验证旧资源或历史记录时先显式打开「对话记录」；不以恢复旧式常驻聊天流来让测试通过。
- 配对验收分别测宽窗内嵌、窄窗内嵌和主区展开，不用已经移除的右栏宽度作为展开上限。逐对文件见 `pair-report.cjs`，需验证分组数和三态数量。
- 性能记录分开标注：手动编排、模型产生方案的全链路、核心已启动后的界面恢复，以及长历史滚动。隔离模型毫秒数不代表真实模型或 Windows 帧率。

### 外部网页预览的验收边界

- 本地 `npm run test:e2e:browser -- resources`：真实生产界面和 Python 核心，原生 WebView2 命令与系统浏览器启动边界由夹具代替。检查点击、展开与收起、地址回调、加载失败、手动外开、关闭恢复焦点与草稿。
- Windows 原生自动检查：设置 `YUNYI_E2E_LIVE_WEB=1` 后运行桌面 `resources` 场景，以 https://example.com/ 检查真实 WebView2 的加载、收起和同一实例恢复。
- Windows 安装版验收：打开对话里的公共项目文档链接，确认网页真正加载且没有弹出系统浏览器；在网页内顺序点两个同窗口链接再用工具栏返回。分别在 100% 与 125% 显示缩放拖分隔线、切全宽、缩放窗口、切换应用页面、关闭预览。网页不可盖住导航和输入区，也不能在重新布局时返回首页。另试离线失败和手动外开。只有实际运行 WebView2 才能签收这一项。

`discovery-value` 默认验证有任务即自动使用所选模型；设置 `YUNYI_DISCOVERY_FIXTURE=fresh` 或 `upgrade`，可用同一浏览器入口分别验证无执行授权的新装、以及带有原全局授权和已下线确认卡的升级。测试供应商和公开源响应是隔离夹具。

全局界面的授权场景还覆盖连续只读查询、幂等定位、关机期间确认过期、拒绝旧按钮及重新授予。

- 统一内容呈现重点验收：`browser reading-polish` 使用真实 CSV 筛选并联查同批 PDF，同时检查宽窗对照、窄窗切换、保留第 2 页和草稿；`browser composition` 核验同一组合面板参数与焦点。

- `npm run test:e2e -- browser execution-scene`：真实核心和受控模型测试任务进度、普通聊天往返、Markdown 成果版本、独立并发局部失败、窄窗、重启自动恢复、发现按需打开、迟到导航与失效数据。设置 `YUNYI_SCENE_EVIDENCE` 可保存现场截图；计时基于本地隔离场景。

- 主区直开已登记 CSV/XLSX 或内置表格：运行 `browser intent-workspace` 核对切换、原表、日期筛选与查看状态；设置 `YUNYI_VERIFY_INLINE_TABLE=1` 后运行 `browser reading-polish` 核对已有内置表格演进到主区及对话记录恢复。两个直开动作都不得发新模型请求。详细步骤从「工作现场」检查，旧消息旁不再有执行折叠。

- `browser surface-orchestration` 验证生成网页原位直开、语义查找、「右边打开原文」复用当前报告来源、「只看原文」与恢复布局不丢筛选或图表实例，以及迟到拦截。使用现有隔离 iframe；外站在 Chromium 下仅验证 WebView2 宿主命令，不访问公网、不发系统外开。设置 `YUNYI_ORCHESTRATION_EVIDENCE` 可留浏览器证据。完整场景打印普通问答、回答与资料同屏、返回现场、预览大小调整的耗时。仅对照改前已有的路径时，`YUNYI_ORCHESTRATION_TIMING_ONLY=1` 只运行直开和普通问答；前后保持相同浏览器和受控 HTTP 夹具，分别用 `YUNYI_E2E_DIST` 和 `PYTHONPATH` 指向对应构建产物及核心代码，多轮交替执行。

用 `npm run test:e2e:browser -- progress` 核对指令反馈、流式预览、窄窗与停止；用 `-- surface-orchestration` 核对等待打开网页时保留现场，停止后迟到响应不覆盖现场。

`YUNYI_VISUAL_CASE=unified-answer-live` 通过真实模型走统一输入：普通文字、核对柱图数值、应用内对照网页宿主、调宽和窄窗、用自然语言打开历史再回到原图。浏览器只验证原生网页宿主调用，不代替 Windows WebView2 验收。

`npm run test:e2e:browser -- visual-workspace` 核对无模型单图与双图、三图和四图随主区宽度换列、宽表、季度裁切及跨断点保留图表实例和明细、缺数据占位。设置 `YUNYI_VISUAL_EVIDENCE` 可保存季度四图等截图。真实模型的 `automatic-visual-live` 再对照普通文字、两种多指标语义请求与原始数值，记录首段、首图、完成和实际布局。

`YUNYI_VISUAL_CASE=workspace-online-live` 从空白现场要求读取世界银行公开的中国名义 GDP 原始观测，展示总量和同比两图。用本次真实读取结果、图表数值和来源一起验收；仅显示链接、只靠模型预训练资料或未取到原始记录均不算通过。该用例还要求一次取数、两轮模型（请求数据和交付整组）、不逐图请求交付；同比由原始观测计算。


年度同源图组复用 `workspace-online-live`：核对真实图表和独立同比一致、选择年份、局部范围调整不重挂图表、网页宿主不重开，以及窄窗页签。受控 `visual-workspace` 验证不同年份窗口的天然缺值不会错配，`YUNYI_VERIFY_LINKED_YEARS=1` 的 `workbench` 验证工作台从图点、键盘和原始表联动读数。


### 公开联网对照

- `packages/core/tests/test_web_batch.py` 验证并行、首个可用证据、慢站取消、逐条私密审核、主备搜索和摘要不算证据，网络使用受控响应，不当成真实提速。
- 将 `YUNYI_VISUAL_CASE` 设置为 `web-batch-sources-live` 或 `web-batch-search-live`，运行 `npm run test:e2e:visual:live`。前者对比同时读取三个官方网站时实际可见的世界银行原数及来源，允许如实标出无法读取的站点；后者验证三条独立搜索的官网证据。都需要本地已有的 OpenCode Go 测试凭据，不要把密钥写入仓库。
- `WEB_BATCH_LIVE` 只输出批次数量、首个可用结果和阶段总耗时；`WEB_LIVE` 对照真实单次网络调用。网页候选出现、获取正文、最后给出回答是三种不同指标；网页拒绝或网络故障应单独记录，不能用引用个数证明读到了正文。

- 速度对照给每个版本各跑至少五轮，分别记录可核对的原数及有效来源数量、最终回答的中位耗时和最慢一轮。超时、无证据或错误引用分别计为失败，不当成更短的成功。 `discovery-indicator-live` 使用实际官方指标与模型，核查原始值能否进入发现卡，和依赖通用网页 DNS 的多站场景分开。


`YUNYI_COMPOSABLE_PANEL=1 npm run test:e2e:browser -- visual-workspace` 从聊天入口验收可组合交互区：分别放出主图、滑块、指标和完成信号，再检查本地联动、键盘焦点、图形身份和宽窄窗。此为有门闩的本地供应商夹具，不围绕网页或外部模型。


原生媒体组合验收：在 `YUNYI_MEDIA_NODES=1` 下运行 `visual-workspace`，覆盖本轮图片引用、伪造引用占位、图标与文字组合、去重、预览返回、历史恢复和宽窄明暗主题。真实模型使用 `visual-live`、`YUNYI_VISUAL_CASE=media-nodes-live`，仅创建隔离的合成图片，由真实工具登记后参与面板。可设置 `YUNYI_MEDIA_EVIDENCE` 保存截图。


HTML 逃生舱验收：`YUNYI_HTML_ESCAPE=1` 下执行 `visual-workspace`，覆盖完整作品登记、旧 inline 标志去重、图表混排、手动启动/停止、CSP 网络阻止、实际三维旋转（软件环境无 WebGL 时使用 CPU 透视投影）、Web Audio 用户启停、展开返回、历史静止。真实模型场景 `YUNYI_VISUAL_CASE=html-escape-live`。设置 `YUNYI_HTML_EVIDENCE` 保存截图。Windows WebView2 原生导航钩子需实际安装验证；Chromium 测试不证明原生进程级隔离。

逃生舱视觉验收场景同时检查共享令牌、透明绘图区、明暗主题同步与 Canvas 重绘，主题切换后同一滑块 DOM 和数值保留；展开预览也使用相同主题，窄窗仍可操作。独立网页不注入逃生舱视觉样式。


### 原生交互扩展

`YUNYI_NATIVE_CONTROLS=1 node tests/desktop/support/delivery-browser.cjs visual-workspace` 验证隔离真实核心的文本、多选、日期区间、双端滑杆、提交、单选/开关外观、图表数据明细与表格联动、空态、宽窄窗及原有数值计算。真实供应商场景 `YUNYI_VISUAL_CASE=native-controls-live` 使用虚构数据，无需外部资料；Windows WebView2 单独核对日期输入、双端滑杆、输入法、焦点与主题。

统一内容排版回归：`YUNYI_UNIFIED_CONTENT=1 node tests/desktop/support/delivery-browser.cjs visual-workspace` 覆盖 Markdown 五列短表、十二列宽表、登记图片、纯文字、原格式请求与宽窄/明暗适配。设置 `YUNYI_VISUAL_CASE=unified-content-live` 通过现有真实供应商入口，使用离线虚构值验证模型实际生成的表格、全部八个原值及整页布局；设置 `YUNYI_VISUAL_EVIDENCE` 保存截图。Chromium 测试不代替 Windows 原生 WebView2；后者仍须验证表格局部滚动、键盘及原生输入。

设置 `YUNYI_VISUAL_CASE=discovery-handoff-live` 运行既有 `visual-live` 入口：预置两条合成发现，不运行公网探索，使用真实模型完成主对话研究交接；核对列表与详情、取消、修改发送、仅处理对应条目和窄窗焦点。

## 单机三角色

在 Windows 源码环境启用核心虚拟环境后，安装更新的 `packages/core` 依赖，使用独立的测试数据目录进行验收。桌面打开时自动带起 Server 和 Worker。独立角色均使用本机回环，默认不开放其他设备访问。

```powershell
# 三个终端也可分别启动：
python -m yunyi_core --role server --data-dir "$HOME/.yunyi-role-test"
python -m yunyi_core --role worker --data-dir "$HOME/.yunyi-role-test"
$env:YUNYI_DATA_DIR = "$HOME/.yunyi-role-test"
npm run tauri -w @yunyi/desktop -- dev

# 角色管理（同一数据目录，已启动服务时）
python -m yunyi_core --role status --data-dir "$HOME/.yunyi-role-test"
python -m yunyi_core --role stop-worker --data-dir "$HOME/.yunyi-role-test"
python -m yunyi_core --role stop-server --data-dir "$HOME/.yunyi-role-test"
```

已打包版本使用安装目录中的 `core/yunyi-core.exe` 代替 `python -m yunyi_core`。务必使用隔离数据目录验证，不修改真实任务；只有明确停止后台角色才关闭其进程。分别验证关窗与托盘退出、节点离线、真实 PowerShell/ACP、硬件查询、在途停止、重连和安装包。核心测试入口 `python -m pytest packages/core/tests/test_local_roles.py` 从实际 HTTP、WS 和独立进程验证请求、文件读写、节点离线、恢复及 ACP/进程路径；设置 `YUNYI_ROLE_LIVE=1` 并通过既有安全凭据入口提供模型密钥可验证实际 DeepSeek。生产前端构建后执行 `node tests/desktop/support/local-roles-browser.cjs` 可验证双客户端和独立进程，使用既有 Python/Chromium 环境变量，`YUNYI_ROLE_EVIDENCE` 记录实拍。Linux 验证不替代原生 Windows 验收。


## 单机 Web 客户端

先构建 `npm run build`，再用当前 Python 环境执行 `python -m yunyi_core --role web --data-dir <绝对隔离目录>`，或从对应已启动的桌面点击「网页端」。打开后在浏览器中提交柱图、查看发现、背景任务、资源，桌面同步更新；两端分别关闭，核对 Server/Worker 保持运行。重启 Server 后旧浏览器会话不再有效，重新打开后核对历史恢复。外部网站通过新标签页访问。

自动验收：`node tests/desktop/support/local-web-browser.cjs`（配置 `YUNYI_TEST_PYTHON`、`PYTHONPATH`、`YUNYI_TEST_CHROMIUM`；真实模型模式 `YUNYI_ROLE_LIVE=1` 使用隔离测试凭据）。浏览器页面直接连接实际 HTTP/WS Server，不注入 Tauri；配对桌面页使用生产 React 与真实桌面适配器进程，Windows WebView2/安装包仍需原生验收。测试包含短时一次性连接码、Origin/Host 校验、cookie 范围、原生角色隔离、双向同步及断线恢复。


## Android 局域网客户端

在仓库根目录安装 npm 依赖（含 `ws`）并配置与本机 Web 回归相同的 Python 和 Chromium。下面的脚本替换了原生 IPC，使用隔离 Server、HTTPS 和 WebSocket 验证配对与共享界面。相机扫码、系统权限、证书存储和 Android WebView 仍需真机核验。

```powershell
npm --prefix apps/android run build:ui
node tests/desktop/support/mobile-lan-browser.cjs
```

[构建与签名](../../README.md#android-局域网客户端开发预览)使用预览版配置。需要开发诊断时使用 `npm run android:build:debug`。查看已有 APK 大小或对比旧 APK：

```powershell
npm run android:size -- "D:\path\new.apk" --baseline "D:\path\old.apk"
```

统计使用 APK 内实际压缩字节（与安装后占用不同），默认 Release 构建严格检查 30 MiB 预算、ARM64 ELF、ZIP 完整性和 APK 签名；独立统计历史 APK 时仍可选 `--max-mib 30` 或 `--verify-release`。原生 Release 编译阶段直接关闭调试信息并剥离符号，避免 Gradle 未实际剥离时将符号带入 APK；保留独立 Debug 构建用于原生调试，R8 映射文件仍由构建工具生成。

## 后台任务契约与自愈

核心验收：`pytest packages/core/tests/test_task_harness.py`，以错误周期报告事件触发实际 Server/Worker 执行、结果诊断、模型分类、候选适配器验证与下一计划槽投递。Linux 使用固定 JSON 输出进程模拟 PowerShell；Windows 使用实际 PowerShell。设置 `YUNYI_TASK_LIVE=1` 与隔离的 OpenCode Go 测试凭据可验证真实 DeepSeek 分类。不得借生产任务试跑；原计划与失败历史保留。

界面回归：后台列表显示最近失败阶段和诊断，展开可见修复记录和版本；修复期间禁止重复运行，停止计划仍可用。部署后实际存在的旧任务，需在已授权的隔离/正常计划中收到首次可识别的无效结果才会触发自愈；不从历史通用错误臆测旧输出。

### Windows Release 包体

`python scripts/desktop-package-size.py` 校验实际安装包及冻结核心，`--core-only` 适用于尚未构建 NSIS 的阶段。检查脚本测试：`python -m pytest tests/test_desktop_package_size.py`。Windows 原生验收使用全新临时数据目录，直接执行安装目录中的 `core/yunyi-core.exe`：

```powershell
.venv/Scripts/python tests/desktop/support/verify-frozen-core.py "<installed>/core/yunyi-core.exe" --models
```

`--models` 使用隔离的本机假供应商覆盖 OpenAI-compatible/Anthropic SDK、Worker 文件读取和真实 Server/Client/Web 传输。它不接触生产任务。Linux 可用同一 production spec 的独立 `packaging-core.spec` 入口（仅替代 Windows API 与测试凭据），不会将 Linux 声称为 Windows 原生结果。若比较包体，在相同依赖下用默认精简构建与 `YUNYI_CORE_FULL=1` 分别重新冻结，并记录实际 NSIS 文件字节数；Linux 压缩对照仅用于判断优化方向。
