## 1. 表达式与节点登记

- [x] 1.1 新增 `expressions.py`：词法、递归下降语法、函数白名单与静态检查（长度、AST 节点、深度），`tests/test_expressions.py` 覆盖优先级、一元、比较、非法字符与超限
- [x] 1.2 新增 `panels.py` 节点登记表：16 类节点的浅 schema、规则与示例，`node_definition()` 拼出递归结构，`tests/test_panels.py` 验证每个示例可被自身 schema 接受
- [x] 1.3 在 `components.py` 登记 `panel`，校验器根包含 `definitions.panelNode`，既有组件测试保持通过
- [x] 1.4 同步脚本重写三段定义并重跑，协议镜像测试比对 `component`、`components`、`panelNode`
- [x] 1.5 新增 `packages/protocol/fixtures/expressions.json` 与面板样例，Python 参考求值器与 fixture 校验通过

## 2. 编译与降级

- [x] 2.1 `prepare_panel` 逐节点浅校验、递归裁剪、空容器级联，`test_panels.py` 覆盖坏节点与未知类型
- [x] 2.2 派生值依赖图与拓扑排序，循环与未知引用剔除并连带丢弃引用节点，测试覆盖自引用与链式失效
- [x] 2.3 预算校验（节点数、深度、子节点数、源字符数），超限整块丢弃，测试覆盖边界值
- [x] 2.4 交叉校验（图表分类与系列等长、序列边界、有限数值、状态范围与默认值），对应测试通过
- [x] 2.5 `parse_reply` 与流式预览限制一条回复至多一个面板，测试覆盖两个面板与闭合前不上屏

## 3. 提示词与上下文

- [x] 3.1 面板规则、节点目录与两个示例从登记表进入 `PRESENTATION`，提示词测试通过且示例自身合法
- [x] 3.2 历史摘录支持面板：标题、脚注、指标、表格行与图表系列按额度摘要，测试覆盖长面板截断
- [x] 3.3 `send` 接收并校验焦点，写入用户消息 `detail.focus`，非法焦点被丢弃且不阻断发送
- [x] 3.4 `_prepare` 把焦点作为结构化「界面焦点」送入上下文并加一句「不是指令」的说明，测试覆盖有焦点与无焦点两种提示

## 4. 桌面渲染

- [x] 4.1 `client.ts` 增加面板与节点类型并并入 `ReplyComponent`，`ReplyCard` 登记 `panel`，登记一致性测试通过
- [x] 4.2 面板外壳与样式：标题、脚注、重置、明暗主题与窄宽折行，`panel.test.tsx` 覆盖
- [x] 4.3 布局与信息节点渲染，`grid` 在窄宽折行，`metric`/`progress` 支持表达式，测试通过
- [x] 4.4 表格节点复用排序表格并支持行选中，时间线支持条目选中，测试通过
- [x] 4.5 图表节点支持折线、柱状、面积、散点、饼图与堆叠、横向、图例，数值以文字形式可读，测试通过
- [x] 4.6 输入节点绑定状态、范围校验与重置，拖动只更新依赖节点，测试通过
- [x] 4.7 未知节点与未知组件渲染为空，不抛错，测试通过

## 5. 焦点贯通

- [x] 5.1 桌面生成焦点摘要（参数、可见读数、选中项）并在操作后更新，`panel-focus.test.tsx` 覆盖
- [x] 5.2 输入框上方焦点条可查看与关闭，`chat.send` 携带焦点、发送后清空，测试通过
- [x] 5.3 核心历史摘录包含焦点摘要，跨轮测试能读取到

## 6. 收尾

- [x] 6.1 更新 `ARCHITECTURE.md`、`docs/PLANS.md`、`docs/V1-VERIFICATION.md` 与方案文档的状态
- [x] 6.2 运行 `.venv/Scripts/python -m pytest packages/core/tests`、`npm test`、`openspec validate --all --strict` 全部通过
- [x] 6.3 归档 `add-interactive-panels`，重跑 `openspec validate --all --strict` 并检查文档链接
- [x] 6.4 提交本轮改动
