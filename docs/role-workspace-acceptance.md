# 用三个职业场景验收通用工作台

用不同数据和结果验证同一个工作台。测试挂载的确定性适配器只放在 `tests/desktop/support/`，常规应用不会注册这些适配器，不新增财务、装修或教务菜单、提示词特判或业务能力。被测的是实际桌面前端、真实 Python 核心、JSON 协议、资源预览、SQLite、浏览器下载与重启。测试使用合成资料与隔离数据目录。

| 场景 | 固定材料和判定 |
| --- | --- |
| 财务对账 | 真实 XLSX、CSV、PDF 格式。同名供应商按编号隔离，资金拆分到两张发票，同一账户的重复流水不重复计账，两账户同号隔离。目标发票差额 ¥1,000；对话调整退款月份后，手续费另列、凭证与下载同版。受控延迟验证旧版不能发布或生成附件。 |
| 装修验收 | 两张同名 PDF，通过版本及摘要关联原件；PNG 现场样例和结构化位置清单，右侧看原证据。一次受控 PDF 读取失败后仅补读原件；手动纠正归属，新增复验材料后为 5 项待整改、2 项待复验、1 项证据不足，重启保留选择。 |
| 教务排课 | 12 场受影响课程，按教师、班级、教室、容量与锁定条件得到 11 场可排、1 场待协调。经有版本限制的本地测试接口重复递送同一停用事件，只入队一次；采纳后仅调整 C11。通知只生成草稿，课表、依据、草稿及导出同版，重启不丢锁。 |

共享协议允许列表、证据、空间区域、待处理通知、声明式动作和草稿；动作按已登记能力和工作台版本校验。共享内核读取冻结的原件，不按旧路径重读，不允许晚到结果发布。本轮没有把测试规则直接交给生成模型，也没有接入真实照片识别、外部教务事件或外部发送。Chromium 验收不等同于 Windows 安装版验收。

## 复跑

```sh
npm run build
npm run test:e2e:browser -- finance-review
npm run test:e2e:browser -- inspection-review
npm run test:e2e:browser -- school-review
npm run test:e2e:browser -- supply-review
npm run test:e2e:browser -- global-surface
```

补充核心入口：使用包含云仪核心及依赖的 Python，运行 `tests/desktop/support/finance-check.py`、`tests/desktop/support/inspection-check.py` 和 `pytest packages/core/tests/e2e/test_e2e_school_review.py`。确定性延迟、断点和事件是故障注入，不是生产数据。
