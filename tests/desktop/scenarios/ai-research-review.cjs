const {openDiscoveries} = require("../support/discovery-view.cjs");
/** Chromium production view + real core + small synthetic point-in-time dossier. */
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { businessShot } = require("../support/business-evidence.cjs");

exports.aiResearchReview = async function aiResearchReview(page, { files, request, restart }) {
  page.setDefaultTimeout(18000);
  await page.setViewportSize({width: 1440, height: 960});
  const results = [];
  const pass = (id, expected, observed, status = "pass") => {
    const record = {id, expected, observed, status, layer: "Chromium + 真实核心／合成输入"};
    results.push(record);
    console.log("AI_BROWSER " + JSON.stringify(record));
  };
  const rpcPacket = (method, params = {}) => request({version: 1, kind: "request", id: randomUUID(), method, params});
  const rpc = async (method, params = {}) => {
    const r = await rpcPacket(method, params);
    assert.equal(r.error, undefined, JSON.stringify(r));
    return r.result;
  };
  const ws = page.getByRole("region", {name: "数据分析工作空间"});
  const summaries = ws.locator(".structured-summary");
  const table = ws.getByRole("table", {name: "分析结果"});
  const edit = page.getByRole("textbox", {name: "消息", exact: true});
  const send = async text => { await edit.fill(text); await edit.press("Enter"); };
  const newest = async () => (await rpc("timeline")).structuredAnalyses[0];
  const read = async (id, version) => (await rpc("structured.get", {id, ...(version ? {version} : {})})).structuredAnalyses[0];
  const until = async f => {
    for (let i = 0; i < 150; i++) {
      const value = await f();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error("等待稳定快照超时");
  };
  assert.equal(files.length, 8);
  const sourceSHA = files.map(name => createHash("sha256").update(fs.readFileSync(name)).digest("hex"));
  const fig = ws.locator("figure").filter({hasText: "约束关系"});
  const visual = ws.getByText("情景视图", {exact: true});
  const state = (delivery, gap) => summaries.getByText(new RegExp(`名义 100，可交付 ${delivery}，缺口 ${gap}`));
  const drawnLabel = label => fig.locator("[data-diagram-node] text").getByText(label,{exact:true});
  const selectFile = async (paths = files.slice(0,2)) => page.locator('input[type=file][accept*="xlsx"]').setInputFiles(paths);

  await page.getByText("本地核心已连接", {exact: true}).waitFor();
  await send("开启全局执行授权");
  await page.getByRole("button",{name:"永久授权全部功能",exact:true}).click();
  await page.getByText("已永久授权全部功能。",{exact:true}).first().waitFor();
  await selectFile();
  await send("启动 AI 产业演练：研究 NorthPulse capacity");
  await state(70,30).waitFor();
  await visual.waitFor();
  await drawnLabel("可交付 · 70").waitFor();
  const v1 = await newest();
  assert.equal(v1.selection.cutoff, "2026-12-05");
  assert.deepEqual(v1.state.projects, ["alpha", "beta"]);
  assert.equal(await table.getByText("未公开项目", {exact: true}).count(), 0);
  pass(20, "截止日未披露的样本不进入投影及项目表", "alpha、beta 可见；2027 才披露的 gamma 不在版本 1");
  pass(92, "100 个名义单位受 70 供电约束，缺口 30", "正文、关系图和版本状态均为 70/30");
  const typed = ws.locator("figure").filter({hasText:"业务关系类型"});
  await typed.waitFor();
  const paths = await typed.locator("[data-diagram-edge]").evaluateAll(items=>items.map(x=>x.getAttribute("d")));
  const captions = await typed.locator("svg > text").filter({hasText:/^(供货|投资|合作)$/}).evaluateAll(items=>
    items.map(x=>[x.textContent, x.getAttribute("x"), x.getAttribute("y")]));
  assert.equal(paths.length, 3);
  assert.equal(new Set(paths).size, 3);
  assert.deepEqual(captions.map(x=>x[0]).sort(), ["供货","合作","投资"].sort());
  assert.equal(new Set(captions.map(x=>JSON.stringify(x.slice(1)))).size, 3);
  pass(22, "同一对公司可绘出供货、投资、合作三种不同关系", "实际 SVG 有三条不同路径、三个不同标签位置");
  pass(66, "多重关系保留，不合并成一条匿名边", "真实期望的角色例在核心协议已验；浏览器独立验证了三种关系，未验指定客户/投资者双角色", "partial");
  const capacity = ws.getByRole("figure", {name:"约束与可交付量",exact:true});
  await capacity.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await capacity.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  await capacity.getByRole("button",{name:/选择 可交付.*70/}).click();
  const proof = page.getByRole("complementary", {name: "分析依据",exact:true});
  const item = proof.locator("[data-slot=disclosure]").filter({hasText:"容量样本 · 第 2 页"});
  await item.locator(".disclosure-trigger").click();
  await item.getByRole("button",{name:"打开对应原件"}).click();
  const pdf = page.getByRole("complementary",{name:"容量样本.pdf 资源面板",exact:true});
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  assert(await pdf.locator("canvas").isVisible());
  pass(19, "从图表的可操作数据点回到对应证据，再打开报告第 2 页", "点击图表数据区的可交付 70，定位证据并实际显示 PDF 第 2/3 页");

  await ws.getByRole("button",{name:"供电增加 20",exact:true}).click();
  await state(90,10).waitFor();
  await drawnLabel("可交付 · 90").waitFor();
  const v2 = await read(v1.id);
  assert.equal(v2.version, v1.version + 1);
  assert.equal(v2.state.power, 90);
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  pass(93, "仅增加供电 20 后实际交付为 90，仍差 10", "同一工作台的新版本正文、图、状态一致；PDF 保持第 2 页");

  await ws.getByRole("button",{name:"封装限制 85",exact:true}).click();
  await state(85,15).waitFor();
  await drawnLabel("封装 · 85").waitFor();
  assert.equal((await read(v1.id)).state.deliverable,85);
  pass(94, "供电 90、封装 85、名义 100 时取瓶颈 85，而非扣两次", "关系图显示封装 85，缺口只有 15");

  await ws.getByRole("button",{name:"北区一期延后半年",exact:true}).click();
  await table.getByRole("cell",{name:"2027-12",exact:true}).waitFor();
  await ws.locator(".panel-timeline").getByText("2027-12",{exact:true}).waitFor();
  assert.equal((await read(v1.id)).visual.layout.children[2].items[0].time,"2027-12");
  assert.equal(await fig.locator('[data-diagram-node="output"] title').textContent(),"可交付 · 85 · 2027-12");
  const region = ws.getByRole("region",{name:"项目区域分布（示意）"});
  await region.getByText("已确认 · 2027-12",{exact:true}).waitFor();
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  pass(95, "项目延期同步到依赖、时间线和地理视图", "关系图、时间线投影、区块示意和表格同版；未验真实地理地图", "partial");

  await send("只看 2028 年以前已确认的项目");
  await table.getByRole("rowheader",{name:"南区扩建",exact:true}).waitFor({state:"hidden"});
  await region.getByRole("button",{name:"南区，0 条记录",exact:true}).waitFor();
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  assert.deepEqual((await read(v1.id)).state.projects,["alpha"]);
  pass(30, "按已确认与年份缩小项目范围，不切换当前 PDF", "表格与区域计数同步；未验证全部四类建设状态", "partial");

  await send("演练图表无效");
  await summaries.getByText(/可视化未通过校验/).waitFor();
  await visual.waitFor({state:"hidden"});
  await table.getByRole("rowheader",{name:"北区一期",exact:true}).waitFor();
  const partial = await read(v1.id);
  assert.equal(partial.status,"partial");
  assert.equal(partial.visual,undefined);
  await send("恢复图表");
  await visual.waitFor();
  await drawnLabel("可交付 · 85").waitFor();
  pass(98, "单独显示失败并保留可用资料，修复后重新呈现", "故意送入非法图表，仅屏蔽图表、证据和数据仍可用；未验并行独立重跑", "partial");

  await send("恢复基准方案");
  await state(70,30).waitFor();
  assert.equal((await read(v1.id,v2.version)).state.deliverable,90);
  assert.equal((await read(v1.id,v1.version)).state.deliverable,70);
  pass(100, "能够恢复基准，旧方案版本仍可读", "基准变回 70，仍能读取第 2 版的 90；未验同时并排", "partial");

  await pdf.getByRole("button", {name:"收起",exact:true}).click();
  await send("生成一页研究报告：NorthPulse 和 capacity plan");
  const report = ws.getByRole("region",{name:"一页研究报告",exact:true});
  const conclusion = report.getByText("结论：同口径最多交付 70，仍缺 30。",{exact:true});
  const reason = report.getByText("原因：交付量由最紧的约束决定，不能把不同环节的缺口直接相加。",{exact:true});
  await conclusion.waitFor();
  const reportChart = report.getByRole("figure",{name:"约束与可交付量",exact:true});
  const reportGraph = report.getByRole("figure",{name:"约束关系",exact:true});
  await reportGraph.waitFor();
  const order = await Promise.all([conclusion,reportChart,reason,reportGraph].map(loc=>loc.boundingBox()));
  assert(order.every((item,index)=>item && (index===0 || item.y > order[index-1].y)),
    "结论→图表→解释→关系图依次可读");
  await page.setViewportSize({width:820,height:940});
  await reportGraph.waitFor();
  assert(await report.evaluate(el=>el.scrollWidth <= el.clientWidth+2), "窄窗报告不能撑破正文");
  await page.setViewportSize({width:1440,height:960});
  pass(111,"从对话生成一个交错呈现的图文研究页，结论在先、解释和图跟随",
    "桌面实际按结论→柱图→原因→关系图呈现；820px 窄窗无横向溢出");

  const noticeTitle="NorthPulse publishes a revised capacity bulletin";
  const candidate=await until(async()=> {
    const s=await rpc("timeline");
    return s.discovery.items.find(item=>item.title===noticeTitle);
  });
  const left=page.getByRole("complementary",{name:"发现",exact:true});
  const evidencePane=page.getByRole("region",{name:"分析依据",exact:true});
  await evidencePane.waitFor();
  assert.equal(await left.count(),0,"打开证据时发现不抢占阅读区域");
  await evidencePane.getByRole("button",{name:"关闭",exact:true}).click();
  await evidencePane.waitFor({state:"detached"});
  await openDiscoveries(page);
  const action=left.getByRole("button",{name:"深入研究："+noticeTitle,exact:true});
  await action.waitFor({timeout:6500});
  assert.equal(await page.locator(".thread .discovery-panel").count(),0,"建议不占报告空间");
  const beforeClick=await rpc("timeline");
  await edit.fill("这是我正在写的草稿");
  assert(await action.isDisabled(),"已有草稿不可覆写");
  await edit.clear();
  await action.click();
  assert.equal(await edit.inputValue(),candidate.draft);
  await page.waitForFunction(el=>document.activeElement===el,await edit.elementHandle());
  const afterClick=await rpc("timeline");
  assert.equal(afterClick.messages.at(-1).id,beforeClick.messages.at(-1).id,"点击建议不能生成新的发送记录");
  assert.equal(afterClick.structuredAnalyses.find(item=>item.id===v1.id).version, beforeClick.structuredAnalyses.find(item=>item.id===v1.id).version);
  assert.equal((await read(v1.id)).objective,v1.objective);
  await edit.fill(candidate.draft+" 请标出披露日期。");
  assert.match(await edit.inputValue(),/请标出披露日期/);
  await edit.clear();
  pass(115,"研究中的公告可从实际左栏填入草稿，不会覆盖已有草稿或发送",
     "打开右侧证据时不抢占，关闭后左栏显示；填入草稿不发送、不改变任务");
  await send("准备复核草稿");
  await ws.getByText("待核对草稿（未发送）",{exact:true}).waitFor();
  const selected = await read(v1.id);
  const fileLink = ws.getByRole("link",{name:"下载分析与建议"});
  await fileLink.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"),fileLink.click()]);
  const exported = JSON.parse(fs.readFileSync(await download.path(),"utf8"));
  assert.equal(exported.version,selected.version);
  assert.deepEqual(exported.state,selected.state);
  assert.deepEqual(exported.visual,selected.visual);
  assert.deepEqual(exported.rows,selected.rows);
  assert.deepEqual(exported.visualEvidence,selected.visualEvidence);
  pass(118, "导出引用同一版图表、约束、数据和证据", "下载 JSON 的版本、状态、图形和行与同一快照完全相等");

  await send("开始慢速情景演练");
  const old = await until(async () => {
    const s=await read(v1.id); return s.status==="loading" && s;
  });
  await selectFile(files.slice(2));
  await send("分析制造业缺料，截止 2026-12-12");
  const other = await until(async () => {
    const s=await newest(); return s.id!==v1.id && s.domain==="supply" && s.status==="complete" && s;
  });
  await ws.getByRole("heading",{name:"缺料分析",exact:true}).waitFor();
  await until(async () => (await read(v1.id,old.version)).status==="complete");
  assert.equal(await ws.getAttribute("data-task-key"),`structured-${other.id}`);
  pass(117, "旧研究晚到不抢占另一个行业工作台", "制造业缺料在前台；AI 产业项目晚到后，仍聚焦缺料工作台");

  await restart({crash:true});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await send("查看历史记录");
  const history=page.getByRole("region", { name: "历史记录"});
  await history.getByRole("button").filter({hasText:"启动 AI 产业演练"}).first().click();
  await history.getByRole("button",{name:"继续这一项",exact:true}).click();
  await ws.getByText("待核对草稿（未发送）",{exact:true}).waitFor();
  assert.deepEqual((await read(v1.id,selected.version)).drafts, exported.drafts);
  pass(116, "重开后从历史恢复项目和草稿", "杀进程后同一工作台及草稿可恢复；未验证公司、时段及右栏完全恢复", "partial");
  await send("以 2026-06-30 为研究截止日");
  await table.getByRole("rowheader",{name:"南区扩建",exact:true}).waitFor({state:"hidden"});
  const cut = await until(async () => {
    const s = await read(v1.id);
    return s.selection.cutoff === "2026-06-30" && s.status === "complete" && s;
  });
  assert.deepEqual(cut.state.projects, ["alpha"]);
  assert.deepEqual((await read(v1.id, v1.version)).state.projects, ["alpha", "beta"]);
  pass(1, "创建研究台，可调整截止日并回看原截至日", "截止日改为 2026-06-30 后只显示 alpha，第 1 版仍保留 alpha、beta");

  await send("整理研究三问：需求从哪里来？｜瓶颈在哪里？｜利润最后归谁？");
  const directory = ws.getByRole("region",{name:"研究目录",exact:true});
  await directory.getByText("需求从哪里来？",{exact:true}).waitFor();
  const questions=directory.getByRole("region",{name:"研究三问",exact:true});
  await questions.getByText("瓶颈在哪里？",{exact:true}).waitFor();
  await questions.getByText("利润最后归谁？",{exact:true}).waitFor();
  assert.equal((await read(v1.id)).selection.questions.length,3);
  pass(2,"用户录入三个研究问题，在同一工作区分类查看","三问在实际工作台出现，核心快照保留代入的三条文本");

  const firstClaim="算力瓶颈会转向供电";
  const secondClaim="支出增长能留在模型层";
  await send(`记录待验证判断：${firstClaim}｜若封装先不足则撤回｜中`);
  await directory.getByText(/若封装先不足则撤回；信心：中/).waitFor();
  const origin=await read(v1.id);
  assert.deepEqual(origin.selection.hypotheses[firstClaim],{counter:"若封装先不足则撤回",confidence:"中"});
  pass(4,"录入可证伪假设，不能把它混入已知事实","原判断和反证条件同时保存在快照并显示于争议栏");
  await send(`记录待验证判断：${secondClaim}｜若毛利没有增长则撤回｜低`);
  await directory.getByText(/若毛利没有增长则撤回；信心：低/).waitFor();
  const claims=(await read(v1.id)).selection.hypotheses;
  assert.equal(claims[firstClaim].counter,"若封装先不足则撤回");
  assert.equal(claims[secondClaim].counter,"若毛利没有增长则撤回");
  pass(5,"每条假设分别保存反证条件","两条不同判断有不同撤回条件，第二条增加不覆盖第一条");
  await send(`记录待验证判断：${firstClaim}｜若已有可用电力则撤回｜低`);
  await directory.getByText(/若已有可用电力则撤回；信心：低/).waitFor();
  assert.equal((await read(v1.id,origin.version)).selection.hypotheses[firstClaim].confidence,"中");
  assert.deepEqual((await read(v1.id,origin.version)).selection.hypotheses,origin.selection.hypotheses);
  pass(9,"改判后仍能回出初始理由与信心","画面改为低信心，核心旧版仍保留原反证及中信心");

  await send("生成研究目录");
  const known=directory.getByRole("region",{name:"已知",exact:true});
  const disputed=directory.getByRole("region",{name:"争议",exact:true});
  const unknown=directory.getByRole("region",{name:"未知",exact:true});
  await known.getByText(/样本名义容量/).waitFor();
  await disputed.getByText(/算力瓶颈会转向供电/).waitFor();
  await unknown.getByText(/实际投运时间/).waitFor();
  pass(10,"产生已知、争议、未知三个可区分的目录","实际页面有三个可定位区域，样本事实、判断和未披露分别呈现");

  for (const [level,count,example] of [["整链",3,"模型与应用"],["环节",2,"北区供电"],["公司",1,"NorthPulse 样本公司"]]) {
    await send("切换研究尺度："+level);
    const graph=ws.getByRole("figure",{name:"研究尺度："+level,exact:true});
    await graph.locator("[data-diagram-node] text").getByText(example,{exact:true}).waitFor();
    assert.equal(await graph.locator("[data-diagram-node]").count(),count);
  }
  assert.equal((await read(v1.id)).selection.planning,"公司");
  pass(8,"整链、环节、公司可以连续切换，不重建任务","同一真实工作台依次绘出 3、2、1 个节点，当前公司是 NorthPulse 样本");
  assert.deepEqual(files.map(name=>createHash("sha256").update(fs.readFileSync(name)).digest("hex")),sourceSHA);
  await businessShot(page,"S05","ai-versioned-scenario");
  assert.equal(new Set(results.map(row=>row.id)).size, results.length);
};
