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
  await selectFile();
  await send("启动 AI 产业演练");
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
  await capacity.locator('summary[aria-label="图表选项"]').click();
  await capacity.getByRole("button",{name:"数据",exact:true}).click();
  await capacity.getByRole("button",{name:/选择 可交付.*70/}).click();
  const proof = page.getByRole("complementary", {name: "分析依据",exact:true});
  const item = proof.locator("details").filter({hasText:"容量样本 · 第 2 页"});
  await item.locator("summary").click();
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
  const history=page.getByRole("dialog",{name:"历史记录"});
  await history.getByRole("button").filter({hasText:"启动 AI 产业演练"}).first().click();
  await history.getByRole("button",{name:"继续此分析",exact:true}).click();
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
  assert.deepEqual(files.map(name=>createHash("sha256").update(fs.readFileSync(name)).digest("hex")),sourceSHA);
  await businessShot(page,"S05","ai-versioned-scenario");
  assert.equal(new Set(results.map(row=>row.id)).size, results.length);
};
