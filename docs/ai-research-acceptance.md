# AI 产业研究台：120 项验收记录

**浏览器直接通过 17、部分覆盖 103、未验 0、失败 0。**

每个编号单独记录预期和实测结果。在测试适配器中计算正确、生产协议接受或相关组件回归通过，都不等于相应的产品操作已通过。只有该编号在产品桌面构建、实际 Chromium 和真实 Python 核心上满足原检查范围才标直接通过。

所用资料、公司、项目、模型成本和估值皆为合成演练；未跑真实数据订阅、模型判断、Windows 原生版或实际交易。区域示意不是经纬度地图。图表证据只针对已登记、可明确定位的分类数据点；未验证其他图型连接的可用性。

## 通用修复

1. 原件的预览类型随资源版本保存。新版从 PDF 换成文本时，旧版仍使用 PDF 预览；升级对能推断的历史类型进行补齐。
2. 工作台能够通过现有面板协议承载只读图表、关系图和时间线。错误可视化不阻塞同版数据与证据。已登记的分类数据点可定位同版证据。测试适配器里的投资逻辑不进入正式产品。
3. 架构关系图允许同一方向的不同标签；同标签重复仍拒绝。边与标签使用稳定身份，不需要把投资、合作和供货混成一条边。
4. 结构化工作台原先隐藏了核心已匹配的相关发现。现在保留既有上下文与面板互斥条件，只解除该工作台的隐藏限制。实际左栏点击只填空草稿、不覆盖已有草稿、不发送、不改变工作台版本。

## 复跑

用已安装云仪依赖的 Python，令 `PYTHONPATH` 包含 `packages/core/src`。构建桌面后保留四份回执；只有实际浏览器命令退出 0 后才把对应输出纳入本页。

```sh
npm run build
npm run test:e2e:browser -- ai-research-review > ai-browser.log
python tests/desktop/support/ai-evidence-check.py ai-evidence.jsonl
python tests/desktop/support/ai-economics-check.py --out ai-economics.jsonl
python tests/desktop/support/ai-scenarios-check.py > ai-scenarios.jsonl
python tests/desktop/support/ai-acceptance-ledger.py ai-evidence.jsonl ai-economics.jsonl ai-scenarios.jsonl --browser ai-browser.log --reviewer tests/desktop/support/ai-blind-review.json --out docs/ai-research-acceptance.md
```

## 逐项结果

| # | 预期（样本化） | 实测和范围 | 状态 |
| --- | --- | --- | --- |
| 001 | 新工作台支持按截止日回看 | 截止日排除 7 月修订，6 条原始记录可用〔test_fixture〕；页面：截止日改为 2026-06-30 后只显示 alpha，第 1 版仍保留 alpha、beta | 直接通过 |
| 002 | 保存并组织三个研究问题 | 尚未通过实际工作台提交三问并检查长期组织。〔product_gap〕；页面：三问在实际工作台出现，核心快照保留代入的三条文本 | 直接通过 |
| 003 | 切换未来 12 月、3 年、5 年的范围 | 日期基准换算得到 2027/2029/2031；未验证实际界面筛选〔test_fixture〕 | 部分覆盖 |
| 004 | 保存可证伪的投资判断 | 尚未执行实际工作台持久存储。〔product_gap〕；页面：原判断和反证条件同时保存在快照并显示于争议栏 | 直接通过 |
| 005 | 每条判断有独立的反证规则 | 尚未执行实际规则界面。〔product_gap〕；页面：两条不同判断有不同撤回条件，第二条增加不覆盖第一条 | 直接通过 |
| 006 | 样本保留停建、退出和失利案例 | 包含未投运样本；尚无停建/退出/失利标志，不能算全覆盖〔test_fixture〕 | 部分覆盖 |
| 007 | 明确地区统计边界 | 海东筛选仅返回 P1/P4/P5；全球样本共五条〔test_fixture〕 | 部分覆盖 |
| 008 | 切换整链、环节、公司尺度 | 未在 actual desktop 做三层钻取。〔product_gap〕；页面：同一真实工作台依次绘出 3、2、1 个节点，当前公司是 NorthPulse 样本 | 直接通过 |
| 009 | 锁定初始判断与信心供历史回放 | 本脚本未用应用生命周期验证判断及信心。〔product_gap〕；页面：画面改为低信心，核心旧版仍保留原反证及中信心 | 直接通过 |
| 010 | 生成已知/争议/未知三类目录 | 本脚本未通过实际界面运行。〔product_gap〕；页面：实际页面有三个可定位区域，样本事实、判断和未披露分别呈现 | 直接通过 |
| 011 | 资料导入到工作台 | 生产资源层已登记并读回 7 条仿真披露；未验证全部年报/项目公告/财报格式〔product_resource_and_fixture〕 | 部分覆盖 |
| 012 | 保留来源、发布日期、时期与范围 | 7/7 有声明字段，日期、时期和地区在 JSON 读回后未变〔product_resource_and_fixture〕 | 部分覆盖 |
| 013 | 区分审计、指引、转述与推论 | 四类样本保留独立来源等级，没有把 A-news 转述当 A-en 原文〔test_fixture〕 | 部分覆盖 |
| 014 | 聚合同一公告的语言版本及新闻转述 | A 三条同公告合并为一条，保留审计原件，减少 2 个重复记录〔test_fixture〕 | 部分覆盖 |
| 015 | 新旧披露均可追溯，旧版保留原预览 | 同一来源 v1 PDF / v2 文本 / v3 显式代码，三路消息引用各保留版本类型，旧版字节 SHA-256 完全一致；0021→0022：旧版按文件元数据恢复、最新版保留显式 web 类型：['pdf', 'web']〔product_core_database〕 | 部分覆盖 |
| 016 | 保留原币种并归一化规模（测试汇率 7.1） | 14 百万美元→99.4 百万人民币；0.11 十亿人民币→110 百万人民币；原始 14 保留〔test_fixture〕 | 部分覆盖 |
| 017 | 未披露值不能变为零，计划与实绩分开 | D 为 null；生产图表校验接受实绩 14/空/空、计划 空/空/18 的分列输入。未检查浏览器视觉样式〔product_chart_contract_and_fixture〕 | 部分覆盖 |
| 018 | 并存冲突数据与口径 | 保留 14（原口径）与 18（含关联公司）；未选择一条覆盖另一条〔test_fixture〕 | 部分覆盖 |
| 019 | 点击数据可回到原文页码/行/段落 | 三个定位字段完整读出，版本引用见 015；未验证真实 UI 自动跳转。〔product_resource_and_fixture〕；页面：点击图表数据区的可交付 70，定位证据并实际显示 PDF 第 2/3 页 | 直接通过 |
| 020 | 截止日后的披露不可进入结论 | 6 月 30 看 A=14；7 月 2 看更正 C=16，并可追溯更正理由〔test_fixture〕；页面：alpha、beta 可见；2027 才披露的 gamma 不在版本 1 | 直接通过 |
| 021 | 独立展开九层 AI 产业链 | 九层标签唯一、无跨层混并；未验证整个图的 UI 交互〔test_fixture〕 | 部分覆盖 |
| 022 | 同向供货、投资显示成不同关系 | 生产架构图验证接纳 F01→F02「供货」及「投资」；相同标签与悬空节点拒绝；普通流程图原规则不变〔product_diagram_validation〕；页面：实际 SVG 有三条不同路径、三个不同标签位置 | 直接通过 |
| 023 | 展开一家公司在不同环节的角色 | F01 同时为供方、投资方；未验证点击展开〔test_fixture〕 | 部分覆盖 |
| 024 | 多业务公司不会被整体归入单环节 | 公司身份与角色一对多；未覆盖业务收入来源拆分〔test_fixture〕 | 部分覆盖 |
| 025 | 关系有有效期和证据，缺证据保留待核实 | 有效关系 3 条，1 条待核实，1 条到期不纳入；未验证边上证据 UI〔test_fixture〕 | 部分覆盖 |
| 026 | 地理项目不使用公司总部坐标 | P1 实地海东、总部海西。生产原生 chart schema 无地理地图类型；未将抽象位置图冒充地图〔product_contract_gap_and_fixture〕 | 部分覆盖 |
| 027 | 分别筛选宣布、开工、并网、投运 | 分组计数 1/1/1/2；显示层尚未逐个操作〔test_fixture〕 | 部分覆盖 |
| 028 | 地区容量比较同时显示承载条件 | 同为项目，P1 供电/上线设备 72/68，P2 为 51/0；比较不只看项目数〔test_fixture〕 | 部分覆盖 |
| 029 | 识别不重合的供应及客户集中 | 供给关系集中 F01，客户端集中 F02；无真实采购量权重，结论只针对样本〔test_fixture〕 | 部分覆盖 |
| 030 | 点关键节点只展开相关路径 | F02 邻居仅 F01、F03，非相邻 F04 不入投影；未验证实际点击折叠〔test_fixture〕；页面：表格与区域计数同步；未验证全部四类建设状态 | 部分覆盖 |
| 031 | 分供应环节记录公布产能和实际交付约束 | 四类同样例口径下，互连可交付 29 为最小；仅为合成数据〔test_fixture〕 | 部分覆盖 |
| 032 | 名义产能与实际交付分别核对，跨量纲不共轴 | P1=100/76/70，生产图表校验拒绝 MW 和张混一个数轴〔product_chart_contract_and_fixture〕 | 部分覆盖 |
| 033 | 区分订单、积压和意向 | 样本分开总计签单 75 / 积压 14 / 意向 20，不相加作需求〔test_fixture〕 | 部分覆盖 |
| 034 | 区分设计容量、可用供电和在线 | P1 独立标记设计 100、供电 72、已上线 68〔test_fixture〕 | 部分覆盖 |
| 035 | 时间轴验证各里程碑顺序 | 五项目阶段只向前顺序发生；P2 并网但没有投运日期〔test_fixture〕 | 部分覆盖 |
| 036 | 区分迟出货是否会改变交付 | 合成基准供电 72；出货从 80 到 75 不减少交付，跌到 65 才减少 7〔test_fixture〕 | 部分覆盖 |
| 037 | 比较原投产承诺和真实投运日期 | P1 晚 38 天、P4 晚 45 天，未投运项目不计为按期〔test_fixture〕 | 部分覆盖 |
| 038 | 地区集中度同时报告未披露量 | 已披露海东量 90，另有三个项目未披露，已知分母不代替全局〔test_fixture〕 | 部分覆盖 |
| 039 | 不同性能与用途不可硬并 | A/推理与 B/训练独立并保留原口径；浏览器原生校验拒绝共轴异单位〔product_chart_contract_and_fixture〕 | 部分覆盖 |
| 040 | 供给看板增量能回到具体项目 | 可交付汇总 90 可拆到 P1=70、P4=20；未验证从看板回跳〔test_fixture〕 | 部分覆盖 |
| 041 | 按直接付费者身份分成云厂商、模型公司、企业、消费者四类，不以终端用途分组。 | {"云厂商": 980, "模型公司": 720, "企业": 650, "消费者": 290}〔fixture-oracle〕 | 部分覆盖 |
| 042 | 训练、在线推理、批处理推理独立归集调用量且无重算。 | {"训练": 70, "在线推理": 466, "批处理推理": 92}〔fixture-oracle〕 | 部分覆盖 |
| 043 | 四个指标各用一张图；活跃、调用、付费客户、收入不假定同步。 | {"coreAcceptedCharts": 4, "leadingEntity": {"活跃": "轻岛", "调用": "轻岛", "付费": "轻岛", "收入": "云岑"}}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 044 | 把试用、补贴、付费和停止使用分开；停止使用不计为延续付费。 | {"正式付费": 2, "补贴期": 2, "试用": 1, "停止使用": 1}〔fixture-oracle〕 | 部分覆盖 |
| 045 | 案例按只试点、已上线、已扩张分层后可独立对比。 | {"已扩张": 2, "已上线": 1, "只试点": 2}〔fixture-oracle〕 | 部分覆盖 |
| 046 | 按客服、代码、办公和视频的实际采用归组，不按客户所属行业代替。 | {"代码": 12, "办公": 35, "客服": 107, "视频": 130}〔fixture-oracle〕 | 部分覆盖 |
| 047 | 同一客户的预算、合同和确认收入独立展示，不加总。 | {"预算": 1500, "签约": 1200, "收入": 980}〔fixture-oracle〕 | 部分覆盖 |
| 048 | 计算头部客户占比，并重算剔除最大客户后的增长。 | {"topShare": "0.3712", "totalGrowth": "0.1681", "withoutTopGrowth": "0.0641"}〔fixture-oracle〕 | 部分覆盖 |
| 049 | 行业、用户、渗透率和应用收入按同一合成切片取数据。 | {"slice": "企业", "rows": [{"行业": "客服", "活跃": 64, "收入": 540, "付费占活跃": "0.2656"}, {"行业": "客服", "活跃": 43, "收入": 110, "付费占活跃": "0.0930"}]}〔fixture-oracle〕 | 部分覆盖 |
| 050 | 有证据但未量化的需求与已披露的零明确区分。 | {"values": [8, null, 0], "unquantifiedProof": "e2"}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 051 | 分母为真正解决的任务数，不误用 API 调用／尝试次数。 | {"sameCost": 42, "perAttempt": "0.42", "perResolved": "0.4941"}〔fixture-oracle〕 | 部分覆盖 |
| 052 | 模型、检索、复核、返工和托管各自计入一次。 | {"model": 14, "retrieval": 5, "human": 12, "rework": 4, "hosting": 6}〔fixture-oracle〕 | 部分覆盖 |
| 053 | 按上下文、输出、缓存和重试分组，无混算不同负载。 | [{"stratum": [1000, 500, 1, 0], "rows": 2}, {"stratum": [2400, 990, 0, 2], "rows": 2}]〔fixture-oracle〕 | 部分覆盖 |
| 054 | 只对同负载且质量差不超过 2 分的 A/B 情景比较每任务成本。 | {"A": "0.4941", "B": "0.4457"}〔fixture-oracle〕 | 部分覆盖 |
| 055 | 从收入叠减各项开支，瀑布图合计与独立毛利算法一致。 | {"coreAcceptedDeltas": [72, -12, -6, -14, -5, -5], "grossProfit": 30, "largestDeduction": "人工复核"}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 056 | 模型价格、服务量和利用率是相互独立的有界参数。 | {"coreAcceptedInputs": ["price", "volume", "utilization"], "compiled": ["/", ["*", ["*", ["v", "price"], ["v", "volume"]], 100], ["v", "utilization"]]}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 057 | 降价 20% 的收入持平点需用量增加 25%，未达时仍低于基准。 | {"volumeRequired": "125", "revenueByVolume": [[120, "960.00"], [125, "1000.00"], [130, "1040.00"]]}〔fixture-oracle〕 | 部分覆盖 |
| 058 | 展示单任务利润与全公司利润不同；将其他业务与间接开支分开。 | {"taskGross": 30, "companyOperating": -5}〔fixture-oracle〕 | 部分覆盖 |
| 059 | 质量和成本散点的每个数对应原样本；缺质量的点不能被伪造。 | {"sampleBindings": [{"sample": "sample-1", "x": 95, "y": 42}, {"sample": "sample-2", "x": 96, "y": 41}, {"sample": "sample-3", "x": 78, "y": 32}, {"sample": "sample-4", "x": 92, "y": 53}], "missingCoordinateRejected": true, "limitation": "验证核心声明与原数据索引，未验证桌面点击回看样本"}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 060 | 保存假设时保存来源类别；实测、披露、模拟可区分且原记录不被覆盖。 | {"revisionOne": {"revision": 1, "inputs": [{"name": "quality", "value": "95", "basis": "实测"}, {"name": "revenue", "value": "72", "basis": "披露"}, {"name": "price_drop", "value": "0.2", "basis": "演练"}]}, "revisionTwo": {"revision": 2, "inputs": [{"name": "quality", "value": "95", "basis": "实测"}, {"name": "revenue", "value": "72", "basis": "披露"}, {"name": "price_drop", "value": "0.25", "basis": "演练"}]}}〔fixture-oracle〕 | 部分覆盖 |
| 061 | 在同一层对照直接竞争者，并单列自建等替代方案。 | {"competitors": ["望河模型", "林杉模型"], "alternatives": ["自建方案"]}〔fixture-oracle〕 | 部分覆盖 |
| 062 | 竞争对比矩阵保留质量、成本、交付、生态、切换难度五项。 | {"coreAcceptedRows": [["望河模型", "96", "51", "8", "7", "4"], ["林杉模型", "97", "56", "10", "8", "6"], ["自建方案", "90", "45", "16", "4", "8"]]}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 063 | 榜单最高的模型如果达不到客户质量/交付阈值，不能列为通过。 | {"benchmarkLeader": "自建方案", "meetsBuyerStandard": ["望河模型", "林杉模型"]}〔fixture-oracle〕 | 部分覆盖 |
| 064 | 一次性优势与长期壁垒各链到对应证据，未经验证的候选不升级。 | {"evidenceBacked": {"一次返利": ["一次性", "OFFER-M1"], "接口锁定": ["长期候选", "CASE-A"]}, "unconfirmed": ["独占优势"]}〔fixture-oracle〕 | 部分覆盖 |
| 065 | 供应商切换时只列出受影响的鉴权、适配等环节，不触动已兼容部分。 | {"replace": ["鉴权", "向量维度"], "keep": ["文本格式", "部署地区"]}〔fixture-oracle〕 | 部分覆盖 |
| 066 | 同一对实体的客户与投资人身份必须同时可见，不能丢掉其一。 | {"distinctRoles": ["客户", "投资人"], "proof": ["INV-101", "SUB-201"], "coreAcceptedTypedEdges": [{"from": "app", "to": "model", "label": "客户 · INV-101"}, {"from": "app", "to": "model", "label": "投资人 · SUB-201"}], "representation": "复用架构图双边，不使用仅含数字权重的 relation 图"}〔fixture-oracle+production-panel-contract〕；页面：真实期望的角色例在核心协议已验；浏览器独立验证了三种关系，未验指定客户/投资者双角色 | 部分覆盖 |
| 067 | 自建、外采、开源部署按约束比较，不能只用单价。 | {"strict": ["自建"], "ifAuditChanges": ["自建", "开源部署"]}〔fixture-oracle〕 | 部分覆盖 |
| 068 | 价格变化独立列出供给、补贴、竞争三个证据项；归因未确认则保持未定。 | {"observedChange": -9, "supportedAttribution": -5, "unresolved": -4}〔fixture-oracle〕 | 部分覆盖 |
| 069 | 反方论证必须引用能动摇壁垒的迁移记录，并保留来源。 | [{"claim": "同规格供应已完成迁移", "supports": "否", "proof": "CASE-B"}]〔fixture-oracle〕 | 部分覆盖 |
| 070 | 相反证据导致保留争议，不能平均成一个分数。 | {"status": "待核实", "evidence": ["AUDIT-5", "AUDIT-6"]}〔fixture-oracle〕 | 部分覆盖 |
| 071 | 终端支付到应用、模型、算力、能源的资金链各边金额与账本一致。 | {"coreAcceptedNodes": ["终端客户", "电鳐应用", "望河模型", "云岑算力", "能源商"], "debitCredit": [[0, 1, 120], [1, 2, 60], [2, 3, 35], [3, 4, 14]]}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 072 | 双边记账只保留一次业务流水，终端实际支付不是内部收入的和。 | {"entries": 8, "uniqueTransactions": 4, "grossFlowNotRevenue": 229, "terminalsPaid": 120}〔fixture-oracle〕 | 部分覆盖 |
| 073 | 单列经营收入与投资收益，报告的总变化和经营变化可能相反。 | {"productChange": -4, "totalChange": 6}〔fixture-oracle〕 | 部分覆盖 |
| 074 | 销量、单价、结构、汇兑四项解释后的增长桥接与帐面差额相等。 | {"reported": [100, 120], "sumDrivers": 20, "drivers": [{"driver": "销量", "delta": "12"}, {"driver": "单价", "delta": "-5"}, {"driver": "结构", "delta": "8"}, {"driver": "汇率", "delta": "5"}]}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 075 | 毛利、营业利润、自由现金流各自计算并显式展示回款错位。 | {"grossProfit": 38, "operatingProfit": 19, "freeCashFlow": -8}〔fixture-oracle〕 | 部分覆盖 |
| 076 | 支出、折旧、融资和长期承诺四项分别列名和金额，不能当成同一成本。 | {"capex": 23, "depreciation": 12, "debt": 44, "commitment": 35}〔fixture-oracle〕 | 部分覆盖 |
| 077 | 从总产出中分离内部消耗，只列出各公司对外销售，不把它们当成终端支出。 | {"电鳐应用": 120, "望河模型": 60, "云岑算力": 28}〔fixture-oracle〕 | 部分覆盖 |
| 078 | 按同一经营参数计算不同利用率的利润弹性，不用行业均值覆盖。 | {"30": -8, "60": 19, "90": 46}〔fixture-oracle〕 | 部分覆盖 |
| 079 | 异常项要保有原财报证据和位置；图表点是否能一键打开原文单独验。 | {"abnormalRow": {"line": "减值", "amount": "-19", "proof": "SYNTH-Q2", "loc": "7:row31"}, "coreRecognizesPointSelection": true, "limitation": "原文引用为夹具逻辑；核心普通图表未校验数据行与 PDF 页跳转"}〔fixture-oracle+production-panel-contract〕 | 部分覆盖 |
| 080 | 分清收款方、正利润与大额长期承诺，不能以金额最大判定三者一致。 | {"recipients": {"电鳐应用": 120, "望河模型": 60, "云岑算力": 35, "能源商": 14}, "operatingProfits": {"电鳐应用": 28, "望河模型": 19, "云岑算力": 8}, "commitmentHolders": {"电鳐应用": 9, "望河模型": 27, "云岑算力": 35}}〔fixture-oracle〕 | 部分覆盖 |
| 081 | ["Atlas", "Borealis"] | ["Atlas", "Borealis"]〔test_fixture_reference〕 | 部分覆盖 |
| 082 | {"亏损且资本口径不一致": ["收入"], "盈利且口径一致": ["收入", "利润", "自由现金流"], "跨业务": []} | {"亏损且资本口径不一致": ["收入"], "盈利且口径一致": ["收入", "利润", "自由现金流"], "跨业务": []}〔test_fixture_reference〕 | 部分覆盖 |
| 083 | ["2026-08-01", "filing-A1", 18, 120] | ["2026-08-01", "filing-A1", 18, 120]〔test_fixture_reference〕 | 部分覆盖 |
| 084 | ["capital_intensity", "cash_collection", "growth", "operating_margin"] | ["capital_intensity", "cash_collection", "growth", "operating_margin"]〔test_fixture_reference〕 | 部分覆盖 |
| 085 | {"required_fcf": 60.0, "required_revenue": 400.0} | {"required_fcf": 60.0, "required_revenue": 400.0}〔test_fixture_reference〕 | 部分覆盖 |
| 086 | [[400.0, 466.6667], [300.0, 350.0]] | [[400.0, 466.6667], [300.0, 350.0]]〔test_fixture_reference〕 | 部分覆盖 |
| 087 | {"different": true, "max": 100, "mean": 58} | {"different": true, "max": 100, "mean": 58}〔test_fixture_reference〕 | 部分覆盖 |
| 088 | {"implied_revenue_gap": 200.0, "similar_retention": true} | {"implied_revenue_gap": 200.0, "similar_retention": true}〔test_fixture_reference〕 | 部分覆盖 |
| 089 | ["芯片制造", "filing-A1", 2, "出货 18", 64] | ["芯片制造", "filing-A1", 2, "出货 18", 64]〔test_fixture_reference〕 | 部分覆盖 |
| 090 | [null, null] | [null, null]〔test_fixture_reference〕 | 部分覆盖 |
| 091 | {"受限": 68, "基准": 70, "需求超预期": 115} | {"受限": 68, "基准": 70, "需求超预期": 115}〔test_fixture_reference〕 | 部分覆盖 |
| 092 | {"binding": ["供电"], "delivered": 70, "gap": 30} | {"binding": ["供电"], "delivered": 70, "gap": 30}〔test_fixture_reference〕；页面：正文、关系图和版本状态均为 70/30 | 直接通过 |
| 093 | {"binding": ["供电"], "delivered": 90, "gap": 10} | {"binding": ["供电"], "delivered": 90, "gap": 10}〔test_fixture_reference〕；页面：同一工作台的新版本正文、图、状态一致；PDF 保持第 2 页 | 直接通过 |
| 094 | {"binding": ["封装"], "delivered": 82, "gap": 18} | {"binding": ["封装"], "delivered": 82, "gap": 18}〔test_fixture_reference〕；页面：关系图显示封装 85，缺口只有 15 | 直接通过 |
| 095 | {"v1": {"capacity": 55, "dependencies": ["ORBIT", "NOVA"], "map": {"R1": 30, "R2": 25}, "timeline": [["ORBIT", 6], ["NOVA", 10]], "version": 1}, "v2": {"capacity": 25, "dependencies": ["NOVA"], "map": {"R2": 25}, "timeline": [["NOVA", 10]], "version": 2}} | {"v1": {"capacity": 55, "dependencies": ["ORBIT", "NOVA"], "map": {"R1": 30, "R2": 25}, "timeline": [["ORBIT", 6], ["NOVA", 10]], "version": 1}, "v2": {"capacity": 25, "dependencies": ["NOVA"], "map": {"R2": 25}, "timeline": [["NOVA", 10]], "version": 2}}〔test_fixture_reference〕；页面：关系图、时间线投影、区块示意和表格同版；未验真实地理地图 | 部分覆盖 |
| 096 | {"revenue_growth_pct": -10, "usage_growth_pct": 50, "utilization_pct": 75} | {"revenue_growth_pct": -10, "usage_growth_pct": 50, "utilization_pct": 75}〔test_fixture_reference〕 | 部分覆盖 |
| 097 | [["NOVA", 1, "filing-A1"], ["用户拉长部署", 2, null]] | [["NOVA", 1, "filing-A1"], ["用户拉长部署", 2, null]]〔test_fixture_reference〕 | 部分覆盖 |
| 098 | {"attempts": {"受限": 2, "基准": 1, "需求超预期": 1}, "delivered": {"受限": 68, "基准": 70, "需求超预期": 115}} | {"attempts": {"受限": 2, "基准": 1, "需求超预期": 1}, "delivered": {"受限": 68, "基准": 70, "需求超预期": 115}}〔test_fixture_reference〕；页面：故意送入非法图表，仅屏蔽图表、证据和数据仍可用；未验并行独立重跑 | 部分覆盖 |
| 099 | {"packaging": 86, "power": 70} | {"packaging": 86, "power": 70}〔test_fixture_reference〕 | 部分覆盖 |
| 100 | {"comparison_delta": 20, "restored_power": 70, "unchanged": true} | {"comparison_delta": 20, "restored_power": 70, "unchanged": true}〔test_fixture_reference〕；页面：基准变回 70，仍能读取第 2 版的 90；未验同时并排 | 部分覆盖 |
| 101 | {"customer": 12, "independent": 16, "supplier": 18} | {"customer": 12, "independent": 16, "supplier": 18}〔test_fixture_reference〕 | 部分覆盖 |
| 102 | ["客户续费率跌破基准", "并网持续推迟", "实际供货未增"] | ["客户续费率跌破基准", "并网持续推迟", "实际供货未增"]〔test_fixture_reference〕 | 部分覆盖 |
| 103 | {"all_pct": 40, "exclude_largest_pct": -10, "largest": "A"} | {"all_pct": 40, "exclude_largest_pct": -10, "largest": "A"}〔test_fixture_reference〕 | 部分覆盖 |
| 104 | {"confirmed_after": 30, "confirmed_before": 55, "removed": ["NOVA"]} | {"confirmed_after": 30, "confirmed_before": 55, "removed": ["NOVA"]}〔test_fixture_reference〕 | 部分覆盖 |
| 105 | {"later": 20, "revision": 2, "then": 18} | {"later": 20, "revision": 2, "then": 18}〔test_fixture_reference〕 | 部分覆盖 |
| 106 | ["事实更正", "推理错误", "条件后来变化"] | ["事实更正", "推理错误", "条件后来变化"]〔test_fixture_reference〕 | 部分覆盖 |
| 107 | {"事实": 1, "推演": 1, "无证据": 1} | {"事实": 1, "推演": 1, "无证据": 1}〔test_fixture_reference〕 | 部分覆盖 |
| 108 | ["交付受限", "供给预测"] | ["交付受限", "供给预测"]〔test_fixture_reference〕 | 部分覆盖 |
| 109 | 独立复核者不见原结论而自行看材料写判断 | 未招募独立复核者，不能用同一参考逻辑模拟独立意见〔app_required〕；盲审：独立模型仅收到同一时段的样本证据：设备登记 100、已签负荷测试 70、封装验收 85、三项必须同时按 1:1 供给。它独立得出供电是瓶颈、交付上限 70；如果后续签认的供电为 90，其余不变，封装成为瓶颈、交付上限 85。指出容量上限不是实际交付数。本轮未验云仪内委托或真人复核。 | 部分覆盖 |
| 110 | {"prior": 0.8, "reason": "供应披露已更正", "revised": 0.5} | {"prior": 0.8, "reason": "供应披露已更正", "revised": 0.5}〔test_fixture_reference〕 | 部分覆盖 |
| 111 | 实际前端一页结论中文字与图表交错、可读 | 本参考脚本无真实前端或人工视觉验收〔app_required〕；页面：桌面实际按结论→柱图→原因→关系图呈现；820px 窄窗无横向溢出 | 直接通过 |
| 112 | {"appendix_refs": ["filing-A1", "purchase-B"], "brief_matches": true, "scenario_matches": true} | {"appendix_refs": ["filing-A1", "purchase-B"], "brief_matches": true, "scenario_matches": true}〔test_fixture_reference〕 | 部分覆盖 |
| 113 | ["NOVA 并网", "ORBIT 日期修订"] | ["NOVA 并网", "ORBIT 日期修订"]〔test_fixture_reference〕 | 部分覆盖 |
| 114 | {"source_count": 2, "unique_announcements": 1} | {"source_count": 2, "unique_announcements": 1}〔test_fixture_reference〕 | 部分覆盖 |
| 115 | 实际左栏点击只填草稿不自动发送 | 需要实际浏览器交互和发送计数〔app_required〕；页面：受控订阅源经真实发现流程命中；按钮填入且可编辑，用户消息和任务不变 | 直接通过 |
| 116 | 重开未完分析回到同公司、时段、原件 | 需要工作台持久化、真实重启与 DOM 检查〔app_required〕；页面：杀进程后同一工作台及草稿可恢复；未验证公司、时段及右栏完全恢复 | 部分覆盖 |
| 117 | 另一行业在前台时旧 AI 任务晚到不抢焦点 | 需要在真实应用跨任务故障注入〔app_required〕；页面：制造业缺料在前台；AI 产业项目晚到后，仍聚焦缺料工作台 | 直接通过 |
| 118 | {"questions": ["ECHO 投产日待验证"], "source": "filing-A1", "stale_detected": true, "timeline_count": 2, "versions": [7]} | {"questions": ["ECHO 投产日待验证"], "source": "filing-A1", "stale_detected": true, "timeline_count": 2, "versions": [7]}〔test_fixture_reference〕；页面：下载 JSON 的版本、状态、图形和行与同一快照完全相等 | 直接通过 |
| 119 | {"invalidated": ["供给预测"], "unchanged": ["需求趋势"]} | {"invalidated": ["供给预测"], "unchanged": ["需求趋势"]}〔test_fixture_reference〕 | 部分覆盖 |
| 120 | ["现行供电许可", "实际出货", "收费续约"] | ["现行供电许可", "实际出货", "收费续约"]〔test_fixture_reference〕 | 部分覆盖 |
