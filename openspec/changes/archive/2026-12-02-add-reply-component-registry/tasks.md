## 1. 登记表与协议

- [x] 1.1 新增 `components.py`：每类组件登记类型、schema 片段、模型规则、示例与可选校验；`component_definition()`、`components_definition()`、`normalized_component()` 从登记表派生，并把 `linear_motion`、`curve`、`comparison` 的既有语义校验迁入。
- [x] 1.2 新增 `scripts/sync-protocol-schema.py`，只重写 `definitions.component` 与 `definitions.components`，重复运行结果不变。
- [x] 1.3 在 `v1.json` 登记 `bar` 变体并补样例（有效与无效各一组），跑通 `test_storage_protocol`。

## 2. 核心

- [x] 2.1 `replies.py` 的提示词与校验改为登记表派生：规则与示例自动拼装，示例本身被 schema 校验。
- [x] 2.2 `conversation.py` 的历史摘录支持 `bar`，按「名称｜数值」成对取舍并优先命中提问词。
- [x] 2.3 用测试覆盖：登记表与协议一致、每个示例合法、柱状图等长与有限数值、超限被拒且正文保留、流式生成时半截柱状图不上屏、追问能取回分类与数值。

## 3. 桌面

- [x] 3.1 新增 `BarCard.tsx`，用 ECharts 画分类柱状图，并在图下列出「分类 · 数值」供键盘与读屏读取。
- [x] 3.2 `ReplyCard.tsx` 改为 `REPLY_VIEWS` 登记表分派；`client.ts` 增加 `Bar` 类型与联合成员；流式揭示把 `bar` 当原子组件。
- [x] 3.3 用测试覆盖：柱状图渲染分类与数值、无操作控件、视图登记与协议类型取值一致。

## 4. 验证与交付

- [x] 4.1 跑 `pytest packages/core/tests`、`npm test -w @yunyi/desktop`、`npx tsc --noEmit`，记录用例数变化。
- [x] 4.2 更新 `ARCHITECTURE.md` 的回答组件段落与 `docs/V1-VERIFICATION.md` 的验证记录。
- [x] 4.3 跑 `openspec validate --all --strict`，归档本变更并把结果纳入同一提交。
