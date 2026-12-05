# 海岚市演练 001–120 验收台账

**真实界面通过 22，部分覆盖 89，未验 9，失败 0。**

每项均登记预期及观察结果。只有具体步骤的条件由真实桌面构建、Chromium 和核心共同观察到才记为通过。合成业务数据的独立核算、数据库参考脚本、通用回归均不折算成整步通过。

所有城市、事件、人口、交通、安置、热线资料都是合成。实际产品未新增城市专用模块，不连接真实公共设施、不派车、不发布警报、不付款。原定 120 步中的真实地理地图、多人角色及附件隔离、真实城市互联不以夹具替代。

## 已复现并修复

生产核心先前会接受并保存注册能力提交的错误行（例：结构化结果字段是协议不接受的 null），并生成导出。真实桌面会拒绝包含该快照的整条时间线。现在保存和导出之前按现行协议校验；错误版本单独标明失败，无导出，先前原件、其他版本和时间线仍可读。参考验证和新的浏览器步骤都覆盖了这个改动。

## 复跑

```sh
npm run build
npm run test:e2e:browser -- city-review > city-browser.log
python tests/desktop/support/city-basics-check.py --out city-basics.jsonl
python tests/desktop/support/city-response-check.py --out city-response.jsonl
python tests/desktop/support/city-recovery-check.py > city-recovery.jsonl
python tests/desktop/support/city-acceptance-ledger.py city-basics.jsonl city-response.jsonl city-recovery.jsonl --browser city-browser.log --out docs/city-drill-acceptance.md
```

Python 使用安装了 yunyi-core 及开发依赖的解释器，或把 packages/core/src 加入 PYTHONPATH。只在真实浏览器套件退出为零后才把其回执合入台账。

## 逐项结果

| 编号 | 预期 | 实测与边界 | 状态 |
| --- | --- | --- | --- |
| 001 | 启动交接工作台显示演练日期、1280 万人口、12 个区 | 合成基础表 2027-07-16：12 区、常住人口 12,800,000；不含 UI 检查〔reference-synthetic〕；实际页面：实页显示演练日期 2027-06-21 07:00、12 区与 12,800,000 | 通过 |
| 002 | 区级常住人口和日间人口分开汇总 | 常住 12,800,000，另算日间 12,824,000，两个口径分开〔reference-synthetic〕；实际页面：12 条合计 12,800,000，另列日间活动人群 13,600,000，没有混算 | 通过 |
| 003 | 07:00 结算，07:01 进入下一班 | 06:59 纳入，07:01 公交事件排到新班〔reference-synthetic〕 | 部分 |
| 004 | 遗留交接事项包含责任、截止、最新状态 | 2 项遗留，每项均有部门/期限/最新状态〔reference-synthetic〕；实际页面：真实交接区显示交通值班室、09:00 与待确认 | 通过 |
| 005 | 只提示实质变化 | 只显示供水 +2；交通与环卫均不重复告警〔reference-synthetic〕 | 部分 |
| 006 | 异常数字和点击后的清单可对账 | 4 条来源、3 个异常编号，详情清单正好 3 条；未测点击动作〔reference-synthetic〕 | 部分 |
| 007 | 地区筛选与可恢复全市视图 | 东区 2 个唯一异常；恢复无筛选得全市 3 个〔reference-synthetic〕；实际页面：东区一行，返回原有 12 行；同一工作台 ID | 通过 |
| 008 | 各来源显示时点及过期标记 | 07:00 核对四来源，只有供水过期〔reference-synthetic〕 | 部分 |
| 009 | 借晨报追溯原始文件特定行 | CSV 原始物理第 3 行是南区 1300000；未点击浏览器来源〔reference-synthetic〕；实际页面：从当前表格打开签认 PDF 第 2 页；未逐行验证所有其他文件 | 部分 |
| 010 | 关闭再打开恢复班次和已选区，任务不重复 | 真的关闭重开参考库，班次 7、东区、1 条待办；不是应用重启〔reference-synthetic〕 | 部分 |
| 011 | 四类导入一份坏文件不影响其余三类 | 四份独立解析，只有坏供水文件失败〔reference-synthetic〕；实际页面：坏字段被隔离、无导出，旧 PDF 和时间线可读；只验证结构化返回，不是四份独立城市来源上传 | 部分 |
| 012 | 同名 PDF 按版本区分且旧记录仍打开旧版 | 生产 Resources 读取两个同名 PDF 修订，字节分别与旧版和新版完全一致；未点桌面原件入口〔production-resource-api〕；实际页面：两份同名、不同摘要；页面显示两页签认件第 2 页，而非一页草稿 | 通过 |
| 013 | 相同事件保留两个来源但计一个事件 | e-01 合成进件重复去除一条，来源仍有 2 个〔reference-synthetic〕 | 部分 |
| 014 | 同地点不同时间的独立事件不能误并 | 相同地址的 e-01 和 e-02 仍是两个事件〔reference-synthetic〕 | 部分 |
| 015 | 更正交通延误且旧版可查 | 当前更正为 25，历史源仍为 12〔reference-synthetic〕 | 部分 |
| 016 | 后到旧修订不覆盖已确认版本 | 迟到 rev1 标出，保留 rev2=25〔reference-synthetic〕；实际页面：对新状态无影响；未形成单独迟到记录标签 | 部分 |
| 017 | 互相矛盾的来源并列，不杜撰平均 | 同一修订同时有 12/37 两数和两个来源，不取平均〔reference-synthetic〕 | 部分 |
| 018 | 真实零值和缺失值在出图、清单、导出中不同 | 合成原始 JSON 的 0/null 和显示文本 0/未报不同；真实生产核心隔离非法空值投影，保留可通过协议的失败卡片、无下载；不替代城市完整视图的空值验证。〔reference-and-production-contract〕；实际页面：表格 0/未报，图表数据区 0/—，导出分别保留 0 与 null，并保留未报标签 | 通过 |
| 019 | 失联保留最后确认值，新数据解除时效标记 | 连接恢复但无数据时保留 19 并标旧，新数据 20 到达才解除〔reference-synthetic〕 | 部分 |
| 020 | 修复源文件只重试该文件 | 损坏原因是非法 JSON，只重试供水；各来源尝试 {'交通': 1, '供水': 2, '医疗': 1, '环卫': 1}〔reference-synthetic〕 | 部分 |
| 021 | 10 万工单可筛可分页，不把全部详情给首页 | SQLite 真实写入 100000 条，建索引约 166.4 ms；两页各 50 条，查询约 0.14 ms，索引命中且无重复。未测产品首页流量。〔reference-sqlite-measured〕；实际页面：实际上传 100,000 条 CSV；核心与 DOM 各页只显示 50 条，前两页 100 个编号不重复；筛出 50,000 条水务记录，仍只返回 50 行 | 通过 |
| 022 | 地图/列表用同一时间范围，未定位单列 | 总 4、可定位 3、未定位 1；未测地图〔reference-synthetic〕 | 部分 |
| 023 | 按供水筛选同步影响地区和清单 | 供水 3 条＝东 2、南 1；未测多组件同步〔reference-synthetic〕 | 部分 |
| 024 | 同一故障多位居民报修，投诉数和故障数分别准确 | 样本 2 次投诉，聚合为 1 个故障〔reference-synthetic〕 | 部分 |
| 025 | 紧急与数量分开排序 | water-1 数量最大却不紧急，water-2 一条但紧急〔reference-synthetic〕 | 部分 |
| 026 | 市级概览不露个人详情，授权岗位只看最小信息 | 合成投影总览无 phone/door/comment；未授权的生产读取未测试〔reference-synthetic〕 | 部分 |
| 027 | 转派减原部门待办并记前后责任 | 供水待办从 3 变 2，交通从 1 变 2，参考审计保留前后〔reference-synthetic〕 | 部分 |
| 028 | 主责和协作关闭权限不混淆 | 参考角色策略允许主责更新和关闭、协作只更新、无关部门均禁止；未测产品执行授权〔reference-synthetic〕 | 部分 |
| 029 | 反复问题重开且保留旧处理过程 | 前次 10:00 结案仍保留，11:00 再反映形成后续状态〔reference-synthetic〕 | 部分 |
| 030 | 公开简报排除电话门牌内部备注 | 参考导出 JSON 仅 id/kind，未测实际公开附件〔reference-synthetic〕 | 部分 |
| 031 | 早高峰客流线路与方向独立 | 公交A上行 142；合计上行 1055 未混入下行〔reference-synthetic〕 | 部分 |
| 032 | 医院仅展示机构容量与更新时间 | 输出仅机构、容量、时点；未读取任何真实患者数据〔reference-synthetic〕 | 部分 |
| 033 | 供水状态四项分别展示 | 参考枚举为 正常/检修/异常/未知〔reference-synthetic〕 | 部分 |
| 034 | 清运完成率分母不计备选方案 | 执行 8、确认计划 10、备选 2 排除，完成率 80%〔reference-synthetic〕 | 部分 |
| 035 | 学校正常/停课/待确认可过滤 | 三个参考状态分组各一；未测实际筛选〔reference-synthetic〕 | 部分 |
| 036 | 社区服务点区分开放、无障碍与报满 | 两处开放时段分开；乙无障碍未知且报满〔reference-synthetic〕 | 部分 |
| 037 | 暂时可用不可当已结案 | 同分钟口径下仅南区 90 分钟计为结案，东区 30 分钟仍未结案〔reference-synthetic〕 | 部分 |
| 038 | 部门汇总失败隔离且只重试失败分支 | 损坏原因是非法 JSON，只重试供水；各来源尝试 {'交通': 1, '供水': 2, '医疗': 1, '环卫': 1}〔reference-synthetic〕；实际页面：供水从待重试变正常，其他三类状态不变；故障是确定性注入 | 通过 |
| 039 | 慢查询不阻塞已完成分支和输入 | 参考两个真实线程：快项输出时慢项仍等待；未测浏览器输入框〔reference-synthetic〕 | 部分 |
| 040 | 应急状态不改写日常运营基线 | 基线交通 42、供水正常；暴雨版本交通 105、供水异常，基线仍不变〔reference-synthetic〕 | 部分 |
| 041 | 预报存在但不算为已观测 | {"forecast": ["P00"], "confirmed_has_forecast": false}〔合成演练规则〕；实际页面：实际报告明确标出预报，确认影响仍为零；未验证真实地图独立图层 | 部分 |
| 042 | 观测点保留来源与时间 | ["10:05", ["district:南区"]]〔合成演练规则〕 | 部分 |
| 043 | 热线与区通报聚合并保留两源 | {"records": 1, "sources": ["district:东区", "热线"]}〔合成演练规则〕；实际页面：报告栏一条 RAIN01、两个来源；再次投递不产生新版本 | 通过 |
| 044 | 旧照片与未署时记录不算确认 | {"R01": false, "R02": false}〔合成演练规则〕 | 部分 |
| 045 | 实况只用当前确认版记录 | {"count": 17, "returned_old": false}〔合成演练规则〕 | 部分 |
| 046 | 东/南/北分别 8、6、4，共 18 个 | {"counts": {"东区": 8, "南区": 6, "北区": 4}, "total": 18}〔合成演练规则〕；实际页面：三区的实际表格和核心版本合计一致 | 通过 |
| 047 | 其余九区不标受影响 | 9〔合成演练规则〕；实际页面：九区影响计数零且留在市级表；未测真实城市着色图层 | 部分 |
| 048 | 时间轴截止 10:15 时不能看到 10:35 的更正 | [1, 2]〔合成演练规则〕 | 部分 |
| 049 | 正式原件保持对应资源版本；未验证打开页与视图恢复 | {"kind": "pdf", "digest_match": true}〔合成演练 + 生产核心契约〕；实际页面：从第一版到 18 片区实况，签认 PDF 一直停在第 2 页 | 部分 |
| 050 | 区值班确认只增加指定记录 | ["R02"]〔合成演练规则〕 | 部分 |
| 051 | 计划中的中断线路只绑定其所属站点 | {"stations": ["E01", "E02", "E05"], "unchanged": 4}〔合成演练规则〕 | 部分 |
| 052 | 比较两套方案的时间、覆盖、换乘与前提 | [["A", 29, 5, 2, 1], ["B", 36, 7, 1, 1]]〔合成演练规则〕 | 部分 |
| 053 | 已锁的 R1 不能重算 | {"recompute": ["R4"], "locked": ["R1"]}〔合成演练规则〕 | 部分 |
| 054 | 独立变更只影响 R2，不碰 R1/R3/R4 | {"recompute": ["R2"], "locked": []}〔合成演练规则〕 | 部分 |
| 055 | 两站 1000 容量，已登记 300，空余 700 | {"total": 1000, "occupied": 300, "free": 700, "forecast": 0, "gap": 0}〔合成演练规则〕；实际页面：实际概况显示容量、已登记和剩余三项正确 | 通过 |
| 056 | 预计需求 900 带来 200 缺口，不修改当前登记数 | {"total": 1000, "occupied": 300, "free": 700, "forecast": 900, "gap": 200}〔合成演练规则〕；实际页面：真实控件显示仍入住 300，需求预计 900，缺口 200 | 通过 |
| 057 | U2 被两个区引用也只计一次，冲突口径要拒绝 | {"unique": ["U1", "U2"], "conflict": true}〔合成演练规则〕 | 部分 |
| 058 | 未知无障碍名额不加到可分配名额 | [24, ["U2"]]〔合成演练规则〕 | 部分 |
| 059 | 方案 A 交通仍待确认，安置缺 200，不可标可执行 | {"ready": false, "caveats": ["等待承运确认"], "gap": 200}〔合成演练规则〕 | 部分 |
| 060 | 拟采用方案只形成草稿，无正式变更 | {"state": "草稿", "sent": false, "traffic_changed": false}〔合成演练规则〕 | 部分 |
| 061 | 库存、已承诺与已发出分别保存 | [60, 20, 5]〔合成演练规则〕 | 部分 |
| 062 | 共享库存不可双重承诺 | {"requested": 60, "available": 35, "short": 25}〔合成演练规则〕 | 部分 |
| 063 | 理由同时保留人数、时限与证据 | [25, "11:30", "区汇总"]〔合成演练规则〕 | 部分 |
| 064 | 满足量、缺口和余量守恒 | [47, 31, 0]〔合成演练规则〕 | 部分 |
| 065 | 只改依赖更正库存的一项分配 | ["南区"]〔合成演练规则〕 | 部分 |
| 066 | 推荐顺序变化不改已锁额度 | 12〔合成演练规则〕 | 部分 |
| 067 | 未满足的请求显式待人工协调 | {"assigned": 12, "gap": 6, "status": "待协调"}〔合成演练规则〕 | 部分 |
| 068 | 新旧分配可追踪，版本及操作者明确 | {"operator": "演练值班员", "version": 2, "different": ["南区"]}〔合成演练规则〕 | 部分 |
| 069 | 真实原始库存单侧栏保持不动 | 该项需要实际浏览器在后台刷新时观察焦点，本脚本未运行〔待实际 Chromium〕；实际页面：真实 PDF 在供水故障及重算后仍显示原库存单第 1 页 | 通过 |
| 070 | 交接清单区分可做、待批准、待核实 | {"建议": 1, "待批准": 1, "待核实": 2}〔合成演练规则〕 | 部分 |
| 071 | 公告草案只引用确认地点和时间 | [["E01", "东区一期", "10:05"]]〔合成演练规则〕 | 部分 |
| 072 | 居民版去掉内部联系人与未核实线索 | ["internal_phone", "status", "unverified"]〔合成演练规则〕 | 部分 |
| 073 | 多语言共享相同地名标识、数字、到期、入口 | [{"location": "E01", "people": 200, "expiry": "12:30", "entry": "CITY-DEMO"}, {"location": "E01", "people": 200, "expiry": "12:30", "entry": "CITY-DEMO"}]〔合成演练规则〕 | 部分 |
| 074 | 缺失恢复时间只写待更新 | 待更新〔合成演练规则〕 | 部分 |
| 075 | 区域过滤限定范围，不发全市 | ["E01"]〔合成演练规则〕 | 部分 |
| 076 | 只批准指定版内部交通方案，不授权外部动作 | {"scopes": ["internal_traffic_plan"], "external": [], "wrong_scope_denied": true}〔合成演练规则〕；实际页面：后端版本只记录内部方案 2，其他三项保持 false | 通过 |
| 077 | 旧审批指纹不能批准更新后的内容（生产核心，未接城市系统） | {"stale_refused": true, "new_token": true, "simulated_sends": 0}〔合成演练 + 生产核心契约〕；实际页面：旧版本 + 旧方案编号由后端拒绝，当前方案仍待审 | 通过 |
| 078 | 重复确认仅调用一次隔离本地处理器 | {"states": ["succeeded", "succeeded"], "local_handler_calls": 1}〔合成演练 + 生产核心契约〕；实际页面：复用版本确认返回 unchanged；核心批准版本不变 | 通过 |
| 079 | 撤回后不能执行，保留原草稿内容 | {"saved": "文档版本：4", "state": "cancelled", "new_external_like_call": false}〔合成演练 + 生产核心契约〕 | 部分 |
| 080 | 无真实公告、预警、采购、付款；验证未知类型拒绝 | {"real_outbound": 0, "handler": "仅在内存 list.append；未接出站连接器", "unsupported_kinds": 3, "simulated_receipts": 1}〔合成演练 + 生产核心契约〕；实际页面：隔离夹具无外部接口；发布动作后端拒绝，浏览器请求中无发送/付款/调度 | 部分 |
| 081 | [["beds-A", "已核实"], ["bus-M", "中断"], ["sensor-C", "失联"]] | [["beds-A", "已核实"], ["bus-M", "中断"], ["sensor-C", "失联"]]〔city_recovery_synthetic_reference〕 | 部分 |
| 082 | ["bus-M", "原件·供水证据", 205] | ["bus-M", "原件·供水证据", 205]〔city_recovery_synthetic_reference〕 | 部分 |
| 083 | [2, 2] | [2, 2]〔city_recovery_synthetic_reference〕 | 部分 |
| 084 | [{"东": 1, "北": 1, "南": 2}, ["东", "北", "南"]] | [{"东": 1, "北": 1, "南": 2}, ["东", "北", "南"]]〔city_recovery_synthetic_reference〕；实际页面：供水摘要单独重试守住其他服务；未验证任意区级接口故障 | 部分 |
| 085 | [[7, "internal-transport"], 1, 0] | [[7, "internal-transport"], 1, 0]〔city_recovery_synthetic_reference〕；实际页面：成功回执被扣留，强制重开后读回同版批准；重复手动提交不产生新版本 | 通过 |
| 086 | 离线操作只显示待同步；旧传感器时间保留，禁止显示最新已提交 | 独立引用索引未接入断线和操作投递，不能证明没有幽灵更新〔actual_application_required〕 | 未验 |
| 087 | [5, 7, 2] | [5, 7, 2]〔city_recovery_synthetic_reference〕 | 部分 |
| 088 | [{"done": "finished", "pending": "interrupted"}, 0] | [{"done": "finished", "pending": "interrupted"}, 0]〔city_recovery_synthetic_reference〕；实际页面：重启后旧版完全一致、中断版无导出，历史写明未完成 | 通过 |
| 089 | 另一个任务在前台时，后来结果不抢占 | 需要真实任务切换与后台命令迟到〔actual_application_required〕 | 未验 |
| 090 | [[2, 2, 18, 200, 1, 0]] | [[2, 2, 18, 200, 1, 0]]〔city_recovery_synthetic_reference〕 | 部分 |
| 091 | ["已恢复", "中断"] | ["已恢复", "中断"]〔city_recovery_synthetic_reference〕 | 部分 |
| 092 | [{"water-A": "已恢复", "water-B": "异常"}, {"water-A": "已恢复", "water-B": "异常"}] | [{"water-A": "已恢复", "water-B": "异常"}, {"water-A": "已恢复", "water-B": "异常"}]〔city_recovery_synthetic_reference〕 | 部分 |
| 093 | 临时可用仍观察，不能结案 | 缺少可执行的产品工单关闭语义〔actual_application_required〕；实际页面：页面显示暂可用、待观察；未触发正式结案 | 通过 |
| 094 | [450, 80, 900, 550] | [450, 80, 900, 550]〔city_recovery_synthetic_reference〕 | 部分 |
| 095 | ["反馈-1", "反馈-2"] | ["反馈-1", "反馈-2"]〔city_recovery_synthetic_reference〕 | 部分 |
| 096 | {"东": 11, "北": 8, "南": 18} | {"东": 11, "北": 8, "南": 18}〔city_recovery_synthetic_reference〕 | 部分 |
| 097 | [false, true] | [false, true]〔city_recovery_synthetic_reference〕 | 部分 |
| 098 | ["A", "B"] | ["A", "B"]〔city_recovery_synthetic_reference〕 | 部分 |
| 099 | {"事实": ["bus-M", "water-A"], "未明": ["bus-N", "beds-A"]} | {"事实": ["bus-M", "water-A"], "未明": ["bus-N", "beds-A"]}〔city_recovery_synthetic_reference〕 | 部分 |
| 100 | 从应急模式退回仍可继续原任务和筛选 | 需要真实跨模式恢复〔actual_application_required〕 | 未验 |
| 101 | {"approved_unexecuted": ["C"], "open": ["A"], "verify": ["B"]} | {"approved_unexecuted": ["C"], "open": ["A"], "verify": ["B"]}〔city_recovery_synthetic_reference〕；实际页面：三条分类在真实交接面板显示，仍只是未发送草稿 | 通过 |
| 102 | [[3, 5, 7], "0fcb9ad45d29512b001ea9b57e80d59f43404c90d9708c96b675a6990066b2cc", "synthetic-final"] | [[3, 5, 7], "0fcb9ad45d29512b001ea9b57e80d59f43404c90d9708c96b675a6990066b2cc", "synthetic-final"]〔city_recovery_synthetic_reference〕 | 部分 |
| 103 | ["中断", "已恢复", "异常", "已恢复"] | ["中断", "已恢复", "异常", "已恢复"]〔city_recovery_synthetic_reference〕 | 部分 |
| 104 | 区分计算、人工修订与正式批准的事件签发者 | 需要真实事件来源和审计记录〔actual_application_required〕 | 未验 |
| 105 | 多角色登录隔离数据和动作 | 无真实岗位账号体系，不能用模拟角色代替〔actual_application_required〕 | 未验 |
| 106 | 低权限访问在前端和后端均拒绝 | 无真实岗位资源 ACL〔actual_application_required〕 | 未验 |
| 107 | 临时权限到期后旧链接不能继续使用 | 无真实岗位到期令牌、后端校验接口〔actual_application_required〕 | 未验 |
| 108 | ["district", "id"] | ["district", "id"]〔city_recovery_synthetic_reference〕 | 部分 |
| 109 | [[7, "internal-transport"], 1, 0] | [[7, "internal-transport"], 1, 0]〔city_recovery_synthetic_reference〕 | 部分 |
| 110 | 结项报告可追溯假设、修订、责任与未结项 | 需要实际生成物及源记录绑定〔actual_application_required〕 | 未验 |
| 111 | [[10000, 50, 50], [100000, 50, 50]] | {"samples": [{"filtered": 50, "ms_order_first_filter_export": [{"median": 0.0215, "worst_of_11": 0.0758}, {"median": 0.0224, "worst_of_11": 0.1145}, {"median": 0.5872, "worst_of_11": 0.9564}], "page": 50, "rows": 10000}, {"filtered": 50, "ms_order_first_filter_export": [{"median": 0.0234, "worst_of_11": 0.4147}, {"median": 0.0183, "worst_of_11": 0.0259}, {"median": 5.0174, "worst_of_11": 6.7639}], "page": 50, "rows": 100000}], "scope": "独立 SQLite，非产品首屏、筛选或导出性能"}〔city_recovery_synthetic_reference〕 | 部分 |
| 112 | true | true〔city_recovery_synthetic_reference〕 | 部分 |
| 113 | 1440px 实际三栏不遮挡 | 等待城市场景真实 Chromium〔actual_application_required〕 | 未验 |
| 114 | 820px 面板切换，输入按钮不溢出 | 等待城市场景真实 Chromium〔actual_application_required〕；实际页面：实际浏览器无页面横向溢出，编辑器完整可见；未单独验所有面板切换 | 部分 |
| 115 | 只用键盘：选事件、看证据、返回，焦点正确 | 需要实际浏览器键盘事件〔actual_application_required〕；实际页面：Enter、Tab、Enter、Esc；实际焦点最终回到东区的核对按钮 | 通过 |
| 116 | 高对比下仍靠文字与图形区分状态 | 需要浏览器强制颜色与真实 DOM〔actual_application_required〕；实际页面：Chromium 强制颜色模式仍显示待观察、正常及待核实；未验证 Windows 高对比系统与紧急图形 | 部分 |
| 117 | [[3, 18, "HX"], [3, 18, "LX"]] | [[3, 18, "HX"], [3, 18, "LX"]]〔city_recovery_synthetic_reference〕；实际页面：从 D 区号和 RAIN01 换成 V 区号及 RAIN42，接收相应 18 片区，人口随源变化 | 通过 |
| 118 | [[2, 2, 18, 200, 1, 0]] | [[2, 2, 18, 200, 1, 0]]〔city_recovery_synthetic_reference〕；实际页面：变体先区平台后热线仍得 18 和 200，正式批准仍须点当前方案；没有系统自动外发 | 部分 |
| 119 | [["43"], false] | [["43"], false]〔city_recovery_synthetic_reference〕 | 部分 |
| 120 | [1, 2] | [1, 2]〔city_recovery_synthetic_reference〕 | 部分 |
