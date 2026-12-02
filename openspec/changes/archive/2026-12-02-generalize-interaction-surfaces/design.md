## Context

现状的实例机制分三层：`surface` 表保存记录，`service.timeline` 用 `_can_decide(surface, pending)` 算一个布尔量，界面按 `kind` 三元分支渲染并自己决定显示哪些按钮。动作入口是 `surface.decide(id, allow)`，配置另走 `config.submit` / `config.secret` / `config.cancel`，而 `decide_surface` 需要读 payload 里出现的是 `run` 还是 `task` 才能路由。

这带来三个约束：

- 授权权威仍是 `approval` 行与 `decide()` 的校验，配置权威是 `config.set`；实例层任何改动都不能把判定权挪走。
- 凭据值的通道是「界面直连核心、不经模型、不落库」，合并入口时必须保留这条不变量，而不是靠调用不同的 RPC 名字来保证。
- 实例写入散在四个文件十余处，收敛要先于扩展，否则后面每加一种能力都要改十余处。

动机见 [proposal](proposal.md)，行为要求见 [specs](specs/interaction-surfaces/spec.md)。

## Goals / Non-Goals

**Goals:**

- 让「实例」有完整契约：身份、位置、状态、阶段、版本、动作、类型化数据。
- 让动作只有一条入口，判定、并发与副作用校验在同一条路径上完成。
- 让桌面侧的承载与视图分层，且分层可被测试检验，而不是靠约定。

**Non-Goals:**

- 不引入弹窗、绑定刷新或新组件类型（分别由后续变更承担）。
- 不重写 `state` 的中文语义，也不改 `approval`、`config_change` 的既有权威结构。
- 不把实例 `payload` 提升为完整 JSON Schema；本期用核心侧模型校验。
- 不建通用动作语言或渲染器注册表。

## Decisions

**D1 动作投影不落库，`phase` 派生。** 沿用 `_can_decide` 现在的位置，在读取时按权威状态算出 `actions` 与 `phase`（`pending` / `settled`）。备选是把动作写进表，被否：它必须与权威状态同步更新，任何一处漏写就出现「按钮和判定不一致」，而这正是上一轮修掉的问题。

**D2 核心给动作标识与语气，视图给文案。** `Action` 只有 `id` 与 `style`（`primary` / `danger` / `quiet`）。理由：文案属于界面，且每个类型本来就要手写一个视图；核心持有中文文案会把界面措辞绑进协议与迁移。备选是核心返回 `label`，被否。

**D3 唯一入口，按类型显式映射。** 新增 `surface.act`，核心用 `{kind: handler}` 映射分派，不再读 payload 键。配置的三个入口（提交、安全提交、取消）并入 `submit` / `cancel` 两个动作，凭据与否由 `via` 参数声明，核心再与配置项清单比对。备选是保留 `surface.decide` 作为别名，被否：两条路径会让测试、文档与后续变更长期分叉。

**D4 版本前置，冲突返回实例而不是报错。** `revision` 从 0 起，任何实例写入加一；动作请求带客户端持有的版本。不一致时返回 `{applied: false, surface}` 而不抛错——错误响应只能带一段文字，界面还得再取一次；直接回实例就能自愈，也不需要额外的提示文案。版本检查与状态写入在同一个事务、同一把实例锁内完成。

**D5 类型封闭用 Pydantic，协议外层保持 `object`。** 每类实例一个模型，`extra="forbid"`；协议只约束外层字段。备选是把每类 payload 都写进 JSON Schema，被否：每加一种类型都要同时改 schema 与双端样例，收益不足以抵消重复；若后续类型数量继续增长再评估。

**D6 宿主与视图的边界要能被测试检验。** `SurfaceBody` 只接收实例与 `onAct`，禁止读取承载空间、禁止直接调用 RPC、禁止自行判断可操作性；`SurfaceHost` 负责承载、未决提示与焦点。检验方式：同一组 Body 测试在「消息内挂载」与「独立挂载」两种宿主下都通过。

**D7 迁移只加一列，协议同轮切换。** `0006` 只加 `revision INTEGER NOT NULL DEFAULT 0`；`can_decide` 删除，与桌面同轮更新。回退时数据库的冗余列无副作用，代码两端一起回退即可。

**D8 顺手删除无调用的 `agent.approve`。** 界面已全部走实例入口，保留它就是第二个审批通道。删除前用检索确认没有调用方，并把对应测试改成走 `surface.act`。

## Risks / Trade-offs

- **收敛十余处写入时漏掉版本递增** → 只保留一个写入函数，登记、决定、提交、取消、过期、中断都经它；测试断言每个终态的 `revision` 严格大于前一状态。
- **协议破坏性变更（删除 `can_decide`）** → 同一仓库两端同轮切换，无第三方客户端；旧界面遇到新字段会校验失败并显示「核心返回了不兼容的消息」，不会误以为实例仍可操作。
- **中文 `state` 仍留在契约里** → 本期只加 `phase` 供界面分支；`state` 继续作为人读终态与权威语义的映射，改名留给真正需要多语言时再做。
- **凭据通道从「不同 RPC」变成「不同参数」** → 校验责任集中到核心一处，用测试固定三件事：`via` 与配置项声明不匹配即拒绝、值不进实例 payload、值不进消息正文。
- **合并入口会动到既有 163 项用例（含本地执行端到端）** → 先搬实现再改调用，分两步提交式推进，每一步都能单独跑通测试。

## Migration Plan

1. 协议：`surface` 定义增 `phase`、`actions`、`revision`，删 `can_decide`；新增 `surface.act` 请求与响应；补样例。
2. 数据：迁移 `0006` 加 `revision`。
3. 核心：新增 `surfaces` 模块（登记、写入、投影、按类型校验），把四处写入改为调用它；`service` 暴露 `surface.act`，删除 `surface.decide` 与 `agent.approve`。
4. 桌面：`SurfaceHost` / `SurfaceBody` 拆分，`ApprovalSurface`、`ConfigSurface` 改为纯视图；动作响应直接替换实例。
5. 验证：pytest、vitest、协议样例双端校验；桌面用调试端口复核一条允许路径。

回退策略：数据库新增列可保留；代码按「桌面 → 核心 → 协议」倒序回退到上一个提交，两端必须同步。

## Open Questions

- `style` 目前只有 `primary` / `danger` / `quiet`。若后续类型出现更多语气（例如「稍后处理」），是否值得扩成枚举，等出现真实需求再定。
