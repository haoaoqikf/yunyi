# 桌面改版验收记录

| 范围 | 运行方式 | 结果 |
| --- | --- | --- |
| 前端全量 | `npm test` | 15 个文件，120 项通过。覆盖历史组件降级、流式重试、五类面板图表及输入联动。 |
| 核心回归 | `.venv/Scripts/python.exe -m pytest packages/core/tests --basetemp <独立目录> -q` | 267 项全部通过。首轮共用临时目录时，重启授权恢复用例失败。该用例单独复跑通过，随后独立目录全量复跑通过。 |
| 本地工作目录及设置 | `node tests/desktop/verify-desktop-ui.cjs config` | 通过，四种外观截图位于 `.tools/ui-config-1796302721491/out`。 |
| 授权确认与取消 | `node tests/desktop/verify-desktop-ui.cjs modal` | 通过，验证焦点、关闭、重开、取消写回及文件保留。截图位于 `.tools/ui-modal-1796302833618/out`。 |
| 文件写入与进度恢复 | `node tests/desktop/verify-desktop-ui.cjs surfaces` | 通过，验证授权后写入、查看执行步骤、重开后的操作状态。 |
| 业务视图与动态回答混排 | `node tests/desktop/verify-desktop-ui.cjs views` | 通过，验证三种业务视图、柱状图、长中文滑块标签、参数联动、重连后保留历史面板，以及流式中断后在原问题处重试。截图位于 `.tools/ui-views-1796303446990/out`。 |
| 真实模型桌面回答 | `node tests/desktop/verify-desktop-ui.cjs real` | 通过，真实答复含比较表，重开后可回看。此项使用隔离桌面测试宿主。 |
| 真实模型组件组合与追问 | `.venv/Scripts/python.exe experiments/providers/verify-real-e2e.py --only components,panel_focus` | 两项通过。各场景运行一次，尚无跨模型稳定性数据。 |

## 固定响应覆盖

| 入口 | 检查 |
| --- | --- |
| `tests/replies.test.tsx` 与 `tests/streaming.test.tsx` | 回复登记与协议一致，正文、折叠步骤和可排序表格按协议顺序呈现，曲线与柱状图可读，重试后保留一条完成的回复。 |
| `tests/panel.test.tsx` 与 `tests/panel-focus.test.tsx` | 布局、展示节点、输入、五种图表与数据明细、局部降级、重置、边界采样和追问焦点。 |
| `tests/views.test.tsx`、`tests/surfaces.test.tsx`、`tests/modal.test.tsx` | 统计图实例、业务数据、授权动作和弹窗状态。 |
| 安装包 `views` | 通过。使用新版隔离安装包内的资源复验混排、长标签、重连和流式重试。截图位于 `.tools/ui-views-1796303527283/out`。 |

新版隔离安装包内的真实模型问答通过。比较表可排序，关闭后重开仍可回看正文及表格。截图位于 `.tools/ui-real-1796303571986/out`。
