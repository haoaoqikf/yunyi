## 1. 协议与数据

- [x] 1.1 在 `packages/protocol/schemas/v1.json` 的 `surface` 定义中加入 `phase`、`revision`、`actions`，删除 `can_decide`，并新增 `surface.act` 的请求与响应分支；用 `npm test -w @yunyi/desktop` 中的协议用例确认校验通过。
- [x] 1.2 更新 `packages/protocol/fixtures/v1.json`，补一个待确认实例、一个已结束实例与一次动作请求/响应，验证两端样例校验一致。
- [x] 1.3 新增迁移 `0006` 为 `surface` 加 `revision INTEGER NOT NULL DEFAULT 0`，用既有测试库升级到 head 并确认旧实例读出的版本为 0。

## 2. 核心

- [x] 2.1 新增 `surfaces` 模块：单一写入函数（登记、更新、结束）负责递增版本，`project()` 生成 `phase` 与 `actions`；为其写单元测试覆盖版本递增与终态空动作。
- [x] 2.2 把 `agent/runtime.py`、`delegation.py`、`agent/tools.py`、`service.py` 中十余处实例写入改为调用该模块，跑 `pytest packages/core/tests` 确认既有审批与配置用例仍通过。
- [x] 2.3 新增 `surface.act`：按 `kind` 映射到审批决定或配置提交/取消，校验实例存在、动作在投影内、版本一致；删除 `surface.decide` 与无人调用的 `agent.approve`，跑本地执行端到端用例确认允许、拒绝、取消与重启路径不变。
- [x] 2.4 配置提交改为 `submit` 动作携带 `via`（`form` / `secret`），核心与配置项声明比对；用测试断言 `via` 不匹配被拒绝、提交值不出现在实例 payload 与消息正文中。
- [x] 2.5 为每类实例的展示字段加 Pydantic 模型（`extra="forbid"`），登记时校验；用测试断言未登记类型被拒绝且不产生实例。

## 3. 桌面

- [x] 3.1 把 `client.ts` 的类型改为 `phase` / `revision` / `actions`，删除 `can_decide`，并更新 `client.ts` 中对 `surface.act` 的调用封装。
- [x] 3.2 抽出 `SurfaceHost` 与 `SurfaceBody`：宿主负责承载与未决提示，视图只接收实例与 `onAct`；用同一组视图测试在「消息内挂载」与「独立挂载」两种宿主下跑通。
- [x] 3.3 把 `ApprovalSurface`、`ConfigSurface` 改为纯视图，按 `actions` 渲染按钮、按 `style` 选择语气，删除依据 `can_decide` 与中文状态的分支；跑 `npm test -w @yunyi/desktop` 确认渲染与交互用例通过。
- [x] 3.4 动作响应直接替换本地实例，去掉一次点击后的整页刷新；用测试断言动作后该实例立即显示终态且没有额外时间线请求。

## 4. 验证

- [x] 4.1 跑 `pytest packages/core/tests`、`npm test -w @yunyi/desktop`、`tsc --noEmit`，确认全部通过并记录用例数变化。
- [x] 4.2 用打包后的核心与假供应商驱动一条允许路径与一条拒绝路径，确认实例就地显示终态、版本递增、旧实例不可再操作，结果记入 `docs/V1-VERIFICATION.md`；真实鼠标点击路径仍无法在锁屏下实测，改由调试端口验收与组件测试覆盖，偏差一并记入验证记录。
- [x] 4.3 跑 `openspec validate --all --strict`，归档本变更并把结果纳入同一提交。

