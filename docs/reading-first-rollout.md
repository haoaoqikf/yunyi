# 阅读优先样板：跨场景扩展

验收基准是已经选定的「专注回顾」单屏。把“先读结论，再看能解释结论的图，最后到细节”应用于现有产品。不要把样板里的演示数据、额外品牌或固定卡片模板带进应用。

| 界面族 | 共用规则 | 回归入口（browser） |
| --- | --- | --- |
| 开始与输入 | 底部输入与正文共用阅读列；空态不画空侧栏 | `progress`, `business-shell` |
| 普通回答与历史正文 | 用字阶组织标题与说明；不改变复制范围或阅读锚点 | `business-shell`, `clipboard` |
| 流式进度、恢复与中断 | 普通回答就地更新，既有窗口和草稿不被推移 | `progress`, `progressive`, `parallel-chat` |
| 对话内表格、图和交互 | 可读数据、明确的主视觉、可用的键盘动作；宽度不足先换行、换列 | `matrix-data`, `matrix-engineering`, `matrix-interaction`, `pairs-*` |
| 左侧发现 | 只在有可处理内容时出现；组距大于条目内部间距 | `discovery`, `suggestions` |
| 右侧文件与图形预览 | 按需显示单一实例；读完关闭时保留原位置及焦点 | `resources`, `global-surface` |
| 全宽查看 | 同一内容切换容器；不复制绘制或丢失状态 | `resources`, `approved-design` |
| 数据与结构化工作台 | 保留足够的分析和筛选空间；证据表不因长字段撑开布局 | `workbench`, `supply-review`, 各 `*-review` |
| 并行任务与进度 | 后台任务在任务面板持续可查；聊天仍是阅读面 | `parallel-chat`, `workbench` |
| 历史入口 | 历史不顶掉在做的事；恢复保持上下文 | `business-shell`, `workbench` |
| 授权、记忆与配置 | 共享字阶和控件，保留确认、取消与失败语义 | `delivery`, `business-shell`, `global-surface` |
| 设置与连接 | 保留正式原生按钮、表单标签、键盘焦点与外观选择 | `release-review`, `approved-design` |

## 复验与证据

- `npm run build` 构建生产前端。用 `npm run test:e2e:browser -- <入口>` 启动生产前端、隔离 SQLite 和核心进程。该测试替代原生传输与可控的供应商回复，不替代真实 Windows 安装版和供应商验收。
- 数据组 D04 同时检查排序、长中文备注完整性及 1440／960／390px 的换行。D01 检查明确的主指标和单系列趋势是否真正同处一个视觉分组。进度回归验证工具执行前后输入框的横坐标和宽度不变。
- 配对覆盖宽屏、深色窄窗及右侧预览。通过数来自脚本的可读性、溢出、语义和交互断言；每对目视检查另记，不用截图的存在或脚本通过替代目视验收。
- [本轮后续验收项](../openspec/changes/refine-shared-visual-system/tasks.md) 逐项关闭。没有直接观察结果的场景不标记通过。
