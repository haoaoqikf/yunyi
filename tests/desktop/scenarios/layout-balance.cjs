const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
async function send(page,prompt){
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const previous=page.locator('article[data-author="assistant"][data-status="完成"]');
  const prev=await previous.count()?await previous.last().getAttribute("id"):null;
  await editor.fill(prompt);await editor.press("Enter");
  await page.waitForFunction(id=>{const a=[...document.querySelectorAll('article[data-author="assistant"][data-status="完成"]')].at(-1);return !!a&&a.id!==id;},prev,{timeout:45000});
  return page.locator('article[data-author="assistant"][data-status="完成"]').last();
}
async function size(page,w,h,reply){
  await page.setViewportSize({width:w,height:h});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
  await reply.evaluate(e=>e.closest(".thread").scrollTop=0);
}
async function shot(page,name) {
  const dir=process.env.YUNYI_VISUAL_EVIDENCE;
  if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});}
}
exports.controlled=async page=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  for(const mode of ["显式","隐式","网格","对照","整页"]) {
    await page.setViewportSize({width:1920,height:1080});
    const prompt=mode==="整页"?"二维构图整页验收，展示样本趋势及解读，使用离线虚构数据。":"二维构图"+mode+"验收，使用原生面板，离线合成数据，不联网。";
    const reply=await send(page,prompt);
    const target=mode==="整页"?reply.locator(".reply-semantic-page").first():reply.locator(mode==="网格"?".panel-grid":".panel-row").first();
    await target.waitFor({timeout:12000});
    const items=target.locator(":scope > *");
    assert.equal(await items.count(),2);
    const table=reply.locator("table").first();
    const isTable=["显式","隐式","网格"].includes(mode);
    if(isTable) {
      await table.waitFor();
      assert.equal(await table.locator("tbody tr").count(),8);
    } else {
      await target.locator('[data-chart-kind="line"]').nth(mode==="对照"?1:0).waitFor();
    }
    await size(page,1920,1080,reply);
    const handles=await items.elementHandles();
    for(const [w,h] of [[1920,1080],[1024,640],[445,475],[1920,1080]]){
      await size(page,w,h,reply);
      const geo=await items.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
      const [a,b]=geo;
      console.log("BALANCE",mode,w,JSON.stringify(geo));
      const side=mode==="对照"&&w===1920;
      if(side) assert(b.left>=a.right-3 && Math.abs(b.top-a.top)<5,"comparable charts should share a row");
      if(w===1920 && isTable) assert((await target.boundingBox()).width<1100,"stacked compact table must not leave a full-width empty card");
      if(mode==="整页"&&w===1920) {
        const pair=reply.locator(".reply-page-figure-pair");
        assert.equal(await pair.getAttribute("data-main-fit"),"true");
        const [plot,note]=await pair.locator(":scope > *").evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
        assert(note.left>=plot.right-3&&Math.abs(note.top-plot.top)<32,"substantive explanation belongs alongside its own chart");
      }
      if(mode!=="对照"||w===445) assert(b.top>=a.bottom-4,mode+" should not reserve a tall empty side");
      assert(await target.evaluate(e=>e.scrollWidth-e.clientWidth<=3));
      for(const handle of handles)assert(await handle.evaluate(e=>e.isConnected));
      if(w===1920||w===445)await shot(page,mode+"-"+w);
    }
    if(isTable) assert.equal(await table.locator("tbody tr").count(),8);
    if(mode==="整页"){
      const chart=reply.locator('[data-chart-kind="line"]').first();
      const handle=await chart.elementHandle();
      await chart.getByRole("button",{name:"图表选项",exact:true}).press("Enter");
      await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
      await chart.locator("table").waitFor();
      assert.equal(await chart.locator("tbody tr").count(),24,"keep all annual values");
      await size(page,445,475,reply);
      assert(await handle.evaluate(el=>el.isConnected));
      assert.equal(await chart.locator("tbody tr").count(),24);
    }
  }
  console.log("PASS 二维构图：五类场景、三种窗口、宽窄复位、24 个年度数据与展开状态");
};

exports.live=async (page,timeout)=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1920,height:1080});
  const prompt="这是一次离线原生界面排版测试，不联网、不生成网页。使用下列虚构数据，先用一句短结论，再画原生折线图（2020到2025年依次为10、12、9、18、20、32），按三个阶段各用一小段完整解读。请同时给出八行原生明细表（A1到A8数量分别10、20、30、40、50、60、70、80），每行有一个简短的说明字段。请根据真实内容量自主构图并用整页方案，保持每项数据完整。";
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill(prompt);await editor.press("Enter");
  const reply=page.locator('article[data-author="assistant"][data-status="完成"]').last();
  await reply.locator('[data-chart-kind="line"]').waitFor({timeout});
  await reply.locator("table").first().waitFor({timeout});
  for(const [w,h] of [[1920,1080],[1024,640],[445,475]]){
    await size(page,w,h,reply);
    const result=await reply.locator(".reply-result").evaluate(el=>{
      const splits=[...el.querySelectorAll('[data-main-fit="true"]')].filter(n=>n.children.length===2);
      const disjoint=splits.map(n=>[...n.children].map(c=>c.getBoundingClientRect().toJSON())).filter(([a,b])=>b.left>=a.right-2&&Math.abs(a.top-b.top)<5);
      return {semantic:el.querySelector("[data-semantic-page]")?.dataset.semanticPage??null,overflow:el.scrollWidth-el.clientWidth,disjoint,figures:el.querySelectorAll('[data-chart-kind="line"]').length,table:el.querySelectorAll('tbody tr').length};
    });
    assert.equal(result.figures,1);
    assert(result.table>=8 && result.overflow<=3);
    for(const [a,b] of result.disjoint) {
      const max=Math.max(a.height,b.height), sum=a.width+b.width;
      assert(![a,b].some(r=>max-r.height>=140&&r.height<max*.43&&r.width*(max-r.height)>=max*sum*.20),"live response has an imbalanced split");
    }
    console.log("LIVE_BALANCE",w,JSON.stringify(result));
    await shot(page,"真实模型-"+w);
  }
};
