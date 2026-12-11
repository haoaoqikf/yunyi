/** Isolated city exercise through actual desktop, strict protocol and Python subprocess. */
const assert = require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const fs=require("node:fs");

exports.cityReview = async function cityReview(page,{files,request,restart,holdResponse,calls}) {
  page.setDefaultTimeout(16000);
  await page.setViewportSize({width:1440,height:940});
  const ids=new Set();
  const record=(id, expected, observed, status="pass")=>{
    assert(!ids.has(id),`重复证据 ${id}`);
    ids.add(id);
    console.log("CITY_BROWSER "+JSON.stringify({id,expected,observed,status,layer:"Chromium + 真实核心／合成输入"}));
  };
  const raw=(method,params={})=>request({version:1,kind:"request",id:randomUUID(),method,params});
  const rpc=async(method,params={})=>{
    const packet=await raw(method,params);
    assert.equal(packet.error,undefined,JSON.stringify(packet));
    return packet.result;
  };
  const active=async(id,version)=>(await rpc("structured.get",{id,...(version?{version}:{})})).structuredAnalyses[0];
  const latest=async()=>(await rpc("timeline")).structuredAnalyses[0];
  const until=async f=>{
    for(let n=0;n<140;n++){
      const result=await f(); if(result) return result;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error("等待演练快照超时");
  };
  const ws=page.getByRole("region",{name:"数据分析工作空间"});
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const table=ws.getByRole("table",{name:"分析结果",exact:true});
  const row=(name)=>table.getByRole("row").filter({has:page.getByRole("rowheader",{name,exact:true})});
  const summary=ws.locator(".structured-summary");
  const heading=ws.getByRole("heading",{name:"海岚市值班工作台",exact:true});
  const go=async text=>{await editor.fill(text);await editor.press("Enter");};
  const digest=(name)=>createHash("sha256").update(fs.readFileSync(name)).digest("hex");
  const untouched=files.map(digest);
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  assert.equal(files.length,8);
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(files.slice(0,5));
  await go("打开海岚市演练");
  await heading.waitFor();
  await summary.getByText(/12 个区 · 常住人口 12,800,000/).waitFor();
  const base=await latest();
  const id=base.id;
  assert.equal(base.state.districts,12);
  assert.equal(base.state.population,12800000);
  assert.equal(base.rows.reduce((n,r)=>n+r.values.population,0),12800000);
  assert.equal(await table.getByRole("rowheader").count(),12);
  await summary.getByText(/演练交接 2027-06-21 07:00/).waitFor();
  record(1,"首页加载演练日期、12 区和 1,280 万常住人口","实页显示演练日期 2027-06-21 07:00、12 区与 12,800,000");
  await summary.getByText(/日间活动人群 13,600,000（单独口径）/).waitFor();
  record(2,"区级常住人口可汇总到全市，并保持人口口径","12 条合计 12,800,000，另列日间活动人群 13,600,000，没有混算");
  await ws.getByText("上一班待办",{exact:true}).click();
  await ws.getByText("复核末班车 · 交通值班室 · 2027-06-21 09:00 · 待确认",{exact:true}).waitFor();
  record(4,"未办显示部门、期限和状态","真实交接区显示交通值班室、09:00 与待确认");
  await ws.getByText("上一班待办",{exact:true}).click();

  await row("东区").getByRole("cell").nth(2).getByText("0",{exact:true}).waitFor();
  await row("南区").getByRole("cell").nth(2).getByText("未报",{exact:true}).waitFor();
  const exportLink=ws.getByRole("link",{name:"下载分析与建议",exact:true});
  const [file]=await Promise.all([page.waitForEvent("download"),exportLink.click()]);
  const exported=JSON.parse(fs.readFileSync(await file.path(),"utf8"));
  assert.equal(exported.rows[0].values.reported,0);
  assert.equal(exported.rows[1].values.reported,"未报");
  const reports=ws.getByRole("figure",{name:"新增报告数量",exact:true});
  await reports.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await reports.page().getByRole("menuitemcheckbox",{name:"数据",exact:true}).click();
  const readout=reports.getByRole("table",{name:"图表数据",exact:true});
  for (const [district,value] of [["东区","0"],["南区","—"]]) {
    await readout.getByRole("row").filter({has:page.getByRole("cell",{name:district,exact:true})})
      .getByRole("cell",{name:value,exact:true}).waitFor();
  }
  assert.deepEqual(exported.visual.layout.children[2].series[0].values.slice(0,2),[0,null]);
  record(18,"图表、表格和导出区分真实零和未报","表格 0/未报，图表数据区 0/—，导出分别保留 0 与 null，并保留未报标签");

  await go("查看十万条工单");
  await summary.getByText(/全部 100,000 条工单。第 1 页，本页 50 条/).waitFor();
  const firstPage=await active(id);
  assert.equal(firstPage.rows.length,50);
  assert.equal(await table.getByRole("rowheader").count(),50);
  await ws.getByRole("button",{name:"下一页工单",exact:true}).click();
  await summary.getByText(/全部 100,000 条工单。第 2 页，本页 50 条/).waitFor();
  const nextPage=await active(id);
  assert.equal(nextPage.rows.length,50);
  assert.equal(new Set([...firstPage.rows,...nextPage.rows].map(entry=>entry.key)).size,100);
  assert.equal(nextPage.rows[0].key,"T000051");
  await ws.getByRole("button",{name:"只看水务工单",exact:true}).click();
  await summary.getByText(/筛选命中 50,000 条/).waitFor();
  const waterTickets=await active(id);
  assert.equal(waterTickets.rows.length,50);
  assert.equal(waterTickets.state.matched,50000);
  assert(waterTickets.rows.every(item=>item.values.category==="水务"));
  assert.equal(await table.getByRole("rowheader").count(),50);
  record(21,"导入 10 万合成工单，分页、筛选不把全部载到首页",
    "实际上传 100,000 条 CSV；核心与 DOM 各页只显示 50 条，前两页 100 个编号不重复；筛出 50,000 条水务记录，仍只返回 50 行");
  await go("退出工单分页");
  await row("东区").waitFor();
  await ws.getByRole("button",{name:"只看东区",exact:true}).click();
  await ws.getByRole("button",{name:"返回全市",exact:true}).waitFor();
  assert.deepEqual((await active(id)).rows.map(r=>r.key),["D01"]);
  await ws.getByRole("button",{name:"返回全市",exact:true}).click();
  await row("南区").waitFor();
  assert.deepEqual((await active(id)).rows.map(r=>r.key),base.rows.map(r=>r.key));
  record(7,"筛选一个区，返回仍是同一工作台的全市总览","东区一行，返回原有 12 行；同一工作台 ID");
  const trigger=row("东区").getByRole("button",{name:"核对",exact:true});
  const evidence=page.getByRole("complementary",{name:"分析依据",exact:true});
  await trigger.focus();
  await page.keyboard.press("Enter");
  await evidence.waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="关闭");
  await page.keyboard.press("Tab");
  assert(await page.evaluate(()=>document.activeElement?.matches("button.disclosure-trigger")));
  await page.keyboard.press("Enter");
  await evidence.getByText(/东区 · 签认记录/).waitFor();
  await page.keyboard.press("Escape");
  await evidence.waitFor({state:"hidden"});
  await page.waitForFunction(el=>document.activeElement===el,await trigger.elementHandle());
  record(115,"键盘打开区级证据、展开原始条目，退出回到原入口","Enter、Tab、Enter、Esc；实际焦点最终回到东区的核对按钮");
  await trigger.click();
  const item=evidence.locator("[data-slot=disclosure]").filter({hasText:"东区 · 签认记录"});
  await item.locator(".disclosure-trigger").click();
  await item.getByRole("button",{name:"打开对应原件",exact:true}).click();
  const pdf=page.getByRole("complementary",{name:"值班记录.pdf 资源面板"});
  await pdf.getByText("2 / 2",{exact:true}).waitFor();
  await pdf.locator("canvas").waitFor({state:"visible"});
  assert.equal(base.rows[0].evidence[0].sha256,untouched[1]);
  assert.notEqual(untouched[1],untouched[2]);
  record(9,"从区级摘要追到原证据","从当前表格打开签认 PDF 第 2 页；未逐行验证所有其他文件","partial");
  record(12,"区分同名 PDF，并打开被引用的一件","两份同名、不同摘要；页面显示两页签认件第 2 页，而非一页草稿");
  await go("播报降雨预报");
  await summary.getByText(/预报不计入实况/).waitFor();
  assert.equal((await active(id)).rows.reduce((n,r)=>n+r.values.impact,0),0);
  record(41,"预报不进入已观测影响计数","实际报告明确标出预报，确认影响仍为零；未验证真实地图独立图层","partial");

  await go("录入积水通报：热线");
  await ws.getByText("积水通报 RAIN01",{exact:true}).waitFor();
  await go("录入积水通报：区平台");
  await ws.getByText(/2 个来源 · 待核实/).waitFor();
  assert.equal(await ws.getByText("积水通报 RAIN01",{exact:true}).count(),1);
  const combined=await active(id);
  const repeat=await rpc("chat.send",{text:"录入积水通报：区平台",structured_id:id});
  assert.equal(repeat.unchanged,true);
  assert.deepEqual((await active(id)).selection.sources.sort(),["区平台","热线"].sort());
  assert.equal((await active(id)).version,combined.version);
  record(43,"两来源只出现一个积水事件","报告栏一条 RAIN01、两个来源；再次投递不产生新版本");
  await go("核实 RAIN01 积水");
  await summary.getByText(/确认影响 18 个/).waitFor();
  const confirmed=await active(id);
  assert.deepEqual(confirmed.state.zones,{D01:8,D02:6,D03:4});
  assert.equal(confirmed.rows.filter(r=>r.values.impact===0).length,9);
  for(const [name,count] of [["东区",8],["南区",6],["北区",4]]) {
    await row(name).getByRole("cell").nth(1).getByText(String(count),{exact:true}).waitFor();
  }
  record(46,"确认影响 8、6、4，合计 18","三区的实际表格和核心版本合计一致");
  record(47,"其他九区不能被标成受影响","九区影响计数零且留在市级表；未测真实城市着色图层","partial");
  assert.deepEqual((await active(id,base.version)).state.zones,{});
  const stale=await rpc("chat.send",{text:"录入已被取代的降雨通报",structured_id:id});
  assert.equal(stale.unchanged,true);
  assert.deepEqual((await active(id)).state.zones,confirmed.state.zones);
  record(16,"旧通报不能回滚现版，迟到记录明确标记","对新状态无影响；未形成单独迟到记录标签","partial");
  await pdf.getByText("2 / 2",{exact:true}).waitFor();
  record(49,"划定范围期间右侧资料不被替换","从第一版到 18 片区实况，签认 PDF 一直停在第 2 页","partial");

  const shelter=ws.getByText(/总容量 1000；已登记 300；剩余 700/);
  await shelter.waitFor();
  assert.equal((await active(id)).state.capacity,1000);
  assert.equal((await active(id)).state.occupied,300);
  record(55,"600+400=1000，300 已登记后余 700","实际概况显示容量、已登记和剩余三项正确");
  await go("预计新增 900 人");
  await ws.getByText(/已登记 300；剩余 700；预计新增 900；缺口 200/).waitFor();
  const expected=await active(id);
  assert.equal(expected.state.gap,200);
  assert.equal(expected.state.forecastDemand,900);
  assert.equal(expected.state.occupied,300);
  record(56,"预计 900 不计入当前入住，缺口 200","真实控件显示仍入住 300，需求预计 900，缺口 200");

  await pdf.getByRole("button",{name:"关闭",exact:true}).click();
  await trigger.click();
  const stockItem=evidence.locator("[data-slot=disclosure]").filter({hasText:"库存原始记录"});
  await stockItem.locator(".disclosure-trigger").click();
  await stockItem.getByRole("button",{name:"打开对应原件",exact:true}).click();
  const stockPanel=page.getByRole("complementary",{name:"演练库存单.pdf 资源面板"});
  await stockPanel.getByText("1 / 1",{exact:true}).waitFor();

  await go("演练供水摘要失败");
  await ws.getByText("供水：待重试",{exact:true}).waitFor();
  const failedWater=await active(id);
  assert.equal(failedWater.state.services.交通,"中断");
  assert.equal(failedWater.state.services.医疗汇总,"可用");
  assert.equal(failedWater.state.services.环卫,"可用");
  await ws.getByRole("button",{name:"重试供水摘要",exact:true}).click();
  await ws.getByText("供水：正常",{exact:true}).waitFor();
  const recoveredWater=await active(id);
  assert.deepEqual({...recoveredWater.state.services,供水:"待重试"},failedWater.state.services);
  record(38,"失败部门单独重试，另外三类维持状态","供水从待重试变正常，其他三类状态不变；故障是确定性注入");
  await stockPanel.getByText("1 / 1",{exact:true}).waitFor();
  assert(await stockPanel.locator("canvas").isVisible());
  record(69,"原始库存单侧栏在后台刷新期间不被抢占","真实 PDF 在供水故障及重算后仍显示原库存单第 1 页");
  record(84,"局部恢复不覆盖其他区","供水摘要单独重试守住其他服务；未验证任意区级接口故障","partial");

  await go("演练提交异常字段");
  await summary.getByText(/工作台结果格式无效/).waitFor();
  const invalid=await active(id);
  assert.equal(invalid.status,"failed");
  assert.equal(invalid.export,undefined);
  assert.deepEqual(invalid.rows,[]);
  assert.equal((await latest()).version,invalid.version);
  await stockPanel.getByText("1 / 1",{exact:true}).waitFor();
  await go("清除演练异常字段");
  await summary.getByText(/预计安置缺口 200/).waitFor();
  assert.equal((await active(id)).status,"complete");
  assert.equal((await active(id,invalid.version)).status,"failed");
  record(11,"一个来源坏数据不能污染整体工作台","坏字段被隔离、无导出，旧 PDF 和时间线可读；只验证结构化返回，不是四份独立城市来源上传","partial");

  await go("拟定内部交通方案");
  const approve=ws.getByRole("button",{name:"只批准本版内部交通方案",exact:true});
  await approve.waitFor();
  const draft=await active(id);
  await go("修订内部交通方案");
  await until(async()=>{const version=await active(id);return version.selection.plan===2 && version.status==="complete";});
  const rejected=await raw("structured.action",{id,version:draft.version,action:"adopt_internal",
    payload:{plan:"1",scope:"internal_transport"}});
  assert(rejected.error && JSON.stringify(rejected.error).includes("已更新"));
  record(77,"更新方案后，旧版不能批准","旧版本 + 旧方案编号由后端拒绝，当前方案仍待审");

  const beforeApprove=await active(id);
  const held=holdResponse(packet=>packet.method==="structured.action"&&packet.params.action==="adopt_internal");
  await approve.click();
  const approvalResult=await held.arrived;
  assert.equal(approvalResult.error,undefined);
  const approved=await until(async()=>{const v=await active(id);return v.state?.approvedInternal && v.status==="complete" && v;});
  assert.equal(approved.state.approvedVersion,2);
  assert.equal(approved.state.published,false);
  assert.equal(approved.state.purchased,false);
  assert.equal(approved.state.paid,false);
  assert.equal(approved.version,beforeApprove.version+1);
  record(76,"只批准指定内部交通方案，不含公告、采购、付款","后端版本只记录内部方案 2，其他三项保持 false");

  // The renderer has not received the successful response. Its context is
  // destroyed and a new real core opens the same SQLite data before we release it.
  await restart({crash:true});
  held.release();
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const afterRestart=await active(id);
  assert.deepEqual(afterRestart,approved);
  const resubmitted=await rpc("structured.action",{id,version:afterRestart.version,action:"adopt_internal",
    payload:{plan:"2",scope:"internal_transport"}});
  assert.equal(resubmitted.unchanged,true);
  assert.equal((await active(id)).version,afterRestart.version);
  record(85,"丢失确认回执后重连读取已批准状态，不自动重提","成功回执被扣留，强制重开后读回同版批准；重复手动提交不产生新版本");
  record(78,"重复提交已批准操作只记录一次","复用版本确认返回 unchanged；核心批准版本不变");
  const outside=await raw("structured.action",{id,version:afterRestart.version,action:"publish_notice",payload:{}});
  assert(outside.error);
  const still=await active(id);
  assert.equal(still.state.published,false);
  assert.equal(still.state.gap,200);
  assert.deepEqual(still.state.zones,{D01:8,D02:6,D03:4});
  assert.equal(calls.filter(p=>["mail.send","payment.submit","dispatch.submit"].includes(p.method)).length,0);
  record(80,"发布、报警、采购、付款真实执行次数为零","隔离夹具无外部接口；发布动作后端拒绝，浏览器请求中无发送/付款/调度","partial");

  if (!(await heading.isVisible())) {
    await go("查看历史记录");
    const history=page.getByRole("region", { name: "历史记录"});
    await history.getByRole("button").filter({hasText:"打开海岚市演练"}).first().click();
    await history.getByRole("button",{name:"继续此分析",exact:true}).click();
    await heading.waitFor();
  }
  await go("公交一线暂时恢复");
  await ws.getByText("交通：暂可用，待观察",{exact:true}).waitFor();
  assert.equal((await active(id)).state.approvedVersion,2);
  record(93,"暂时可用仍待观察，不直接结案","页面显示暂可用、待观察；未触发正式结案");
  await go("显示未完成交接");
  await ws.getByText("交接草稿（未发送）",{exact:true}).waitFor();
  await ws.getByText("交接草稿（未发送）",{exact:true}).click();
  for(const item of [/未办：/,/待核实：/,/已批准未执行：/]) await ws.getByText(item).waitFor();
  record(101,"交接分别列出未办、待核实、已批未执行","三条分类在真实交接面板显示，仍只是未发送草稿");
  await page.emulateMedia({forcedColors:"active"});
  assert(await page.evaluate(()=>matchMedia("(forced-colors: active)").matches));
  await ws.getByText("交通：暂可用，待观察",{exact:true}).waitFor();
  await ws.getByText("供水：正常",{exact:true}).waitFor();
  await ws.getByText(/待核实：/).waitFor();
  record(116,"强制高对比仍有文字区分状态","Chromium 强制颜色模式仍显示待观察、正常及待核实；未验证 Windows 高对比系统与紧急图形","partial");
  await page.emulateMedia({forcedColors:"none"});

  const beforeFailure=await active(id);
  await go("启动一项尚未完成的汇总");
  const interrupted=await until(async()=>{const s=await active(id);return s.status==="loading"&&s;});
  await restart({crash:true});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const now=await active(id,interrupted.version);
  assert.equal(now.status,"failed");
  assert.equal(now.export,undefined);
  assert.deepEqual(await active(id,beforeFailure.version),beforeFailure);
  const history=await rpc("history.inspect",{kind:"structured",id});
  assert.match(history.historyDetail.items[0].answer,/上次计算未完成/);
  record(88,"强制终止切断正在运行的汇总，不重放；旧完成版本可恢复","重启后旧版完全一致、中断版无导出，历史写明未完成");

  // Repeat the central path with different district IDs, arrival order and counts.
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(files.slice(5));
  await go("打开海岚市演练：变体");
  await row("海一区").waitFor();
  const variant=await latest();
  assert.notEqual(variant.id,id);
  await go("录入积水通报：区平台");
  await ws.getByText("积水通报 RAIN42",{exact:true}).waitFor();
  await go("录入积水通报：热线");
  await ws.getByText(/2 个来源 · 待核实/).waitFor();
  await go("核实 RAIN42 积水");
  await summary.getByText(/确认影响 18 个/).waitFor();
  const alternate=await active(variant.id);
  assert.deepEqual(alternate.state.zones,{V01:8,V02:6,V03:4});
  assert.notEqual(alternate.rows[0].values.population,base.rows[0].values.population);
  record(117,"替换区号、事件编号与人口后仍能完成影响范围核对",
    "从 D 区号和 RAIN01 换成 V 区号及 RAIN42，接收相应 18 片区，人口随源变化");
  await go("预计新增 900 人");
  await summary.getByText(/预计安置缺口 200/).waitFor();
  await go("拟定内部交通方案");
  await approve.waitFor();
  assert.equal((await active(variant.id)).state.published,false);
  assert.equal((await active(variant.id)).state.approvedInternal,false);
  record(118,"反转上报顺序不改变影响范围、安置缺口和批准边界",
    "变体先区平台后热线仍得 18 和 200，正式批准仍须点当前方案；没有系统自动外发","partial");

  await page.setViewportSize({width:820,height:940});
  await heading.waitFor();
  const bounds=await editor.boundingBox();
  assert(bounds && bounds.x>=0 && bounds.x+bounds.width<=821 && bounds.y>=0 && bounds.y+bounds.height<=941);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
  assert(await page.getByRole("button",{name:"发送",exact:true}).isVisible());
  record(114,"820px 窄窗不挤出输入和操作","实际浏览器无页面横向溢出，编辑器完整可见；未单独验所有面板切换","partial");
  await page.setViewportSize({width:1440,height:940});
  assert.deepEqual(files.map(digest),untouched);
};
