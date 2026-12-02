## Why

审批与配置已经共用 `surface` 表，但「实例」只到记录层：`kind` 同时是语义类型和渲染分派键，动作只有一个表达是非题的 `surface.decide`，配置另走三个 RPC，核心再按 payload 里出现哪个键决定路由，界面则自己把中文状态映射成按钮。再往上加承载空间、实时更新或新组件，都会在这几处分叉出第二条实现。

## What Changes

- `surface` 增加递增版本 `revision`；时间线返回派生的 `phase` 与核心投影的 `actions`，删除 `can_decide`。
- 新增唯一动作入口 `surface.act`（实例标识、动作标识、版本、可选提交值），删除 `surface.decide` 与按 payload 键的二次分派。
- 实例展示数据按类型封闭校验：状态、动作、版本由核心按权威数据生成，模型不能提供。
- 桌面把 `kind` 三元分支换成「宿主 + 视图」两层：`SurfaceHost` 负责承载与焦点，`SurfaceBody` 按类型渲染；本期宿主只有内嵌一种。
- 动作响应直接返回执行后的实例，界面不再为一次点击重取整页时间线。
- **BREAKING**：`timeline` 的实例字段删除 `can_decide`，协议样例与两端校验同轮更新。

## Capabilities

### New Capabilities

无。本期不引入新的能力域。

### Modified Capabilities

- `interaction-surfaces`: 可操作性从「一个布尔判定」改为「核心投影的动作列表」；新增动作带版本只生效一次、实例内容按类型封闭、动作结果即最新状态三项要求。

## Impact

- 数据库迁移 `0006`：`surface` 增加 `revision`（默认 0），不回填业务数据。
- 共享协议 `packages/protocol/schemas/v1.json` 与样例：`surface` 定义增删字段，新增 `surface.act` 请求与响应。
- 核心：`service.py`、`agent/runtime.py`、`delegation.py`、`agent/tools.py` 里十余处实例写入收敛到新的 `surfaces` 模块；配置项校验与凭据通道不变。
- 桌面：`App.tsx` 的实例分支、`ApprovalSurface.tsx`、`ConfigSurface.tsx`、`client.ts` 类型。
- 测试：现有 163 项 core 用例与 78 项 desktop 用例需随之调整，新增动作投影、版本冲突、跨类型校验用例。
- 协议破坏性变更只在同一仓库的两端之间发生，没有第三方客户端；回退需同时回退两端，数据库无格式变化。
