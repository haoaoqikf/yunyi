const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
exports.baseline = async (page, data) => {
  const type=process.env.YUNYI_DEFAULT_CONTROL || "baseline";
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const viewport = {width:1707,height:864};
  await page.setViewportSize(viewport);
  const measureCanvas = () => page.locator(".scene-base").first().evaluate(e=>({w:e.clientWidth,h:e.closest(".thread")?.clientHeight??e.clientHeight}));
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const prompt = type === "model" ? "默认整页模型样例" : type === "mixed" ? "默认整页损坏样例" : "默认整页隔离样例";
  await editor.fill(prompt+"：画一张流程图并解释，只用离线虚构样例。");
  const t0=Date.now();
  await editor.press("Enter");
  const first=page.getByText("隔离场景：用八个步骤概览七段研究记录。",{exact:true}).waitFor().then(()=>Date.now()-t0);
  const firstPlot=page.locator('[data-diagram-node]').first().waitFor().then(()=>Date.now()-t0);
  const reply=page.getByRole("region",{name:"当前回答",exact:true}).locator('article[data-status="完成"][data-author="assistant"]').last();
  await reply.locator('.panel-diagram').waitFor({timeout:15000});
  const size=await measureCanvas();
  await page.setViewportSize({width:viewport.width+1707-size.w,height:viewport.height+864-size.h});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await reply.evaluate(e=>e.scrollIntoView({block:"start"}));
  const before=await reply.evaluate(e=>{
    const chart=e.querySelector(".reply-chart-slot");
    return {source:!!e.querySelector('[aria-label="八步主线"]'),
        chart:chart.getBoundingClientRect().toJSON(),nodes:chart.querySelectorAll('[data-diagram-node]').length,
        edges:chart.querySelectorAll("[data-diagram-edge]").length,
        section:[...e.querySelectorAll('.markdown h2')].map(h=>[h.textContent,h.getBoundingClientRect().top]),
        brief:e.querySelector('.markdown p').getBoundingClientRect().toJSON(),
        page:e.querySelector('[data-answer-page]')?.getAttribute('data-answer-page')};
  });
  const times={first:await first,chart:await firstPlot,total:Date.now()-t0};
  let readout=null;
  if(data){
    const cp=require("node:child_process");
    const output=cp.spawnSync(process.env.YUNYI_TEST_PYTHON||"python",["-c",
      "import sqlite3,sys,json;db=sqlite3.connect(sys.argv[1]);r=db.execute('SELECT usage FROM agent_run ORDER BY id DESC LIMIT 1').fetchone(); print(r[0] if r and r[0] else '{}')",
      path.join(data,"yunyi.sqlite3")],{encoding:"utf8"});
    if(output.status===0)readout=JSON.parse(output.stdout);
  }
  console.log("DEFAULT_CONTROL",JSON.stringify({type,view:await measureCanvas(),times,requests:readout?.requests,toolCalls:readout?.tool_calls,...before}));
  assert.equal(before.nodes,8);
  assert.equal(before.edges,7);
  assert.equal(before.section.length,7);
  assert.equal(await reply.locator('a[href="https://example.com/acceptance/initial"]').count(),1);
  assert.equal(readout?.requests,1);
  assert.equal(readout?.tool_calls,0);
  if(type==="baseline"){
    assert(before.section[0][1]>before.chart.bottom-2,"original scenario starts all seven topics below the chart");
    assert(before.chart.right < 1707*0.82,"baseline shows large unused right-hand region");
  }else{
    assert.equal(before.page,type,"source must distinguish normalized model and fallback");
    assert(before.section[0][1]<before.chart.bottom-20,"first section must now appear beside the chart");
    const diagram=reply.locator('.panel-diagram');
    const host=await diagram.elementHandle();
    await diagram.getByRole("button",{name:"图形选项"}).press("Enter");
    await page.getByRole("menuitemcheckbox",{name:"查看文字结构"}).press("Enter");
    await diagram.locator(".diagram-transcript").waitFor();
    const original=await diagram.locator(".diagram-transcript").innerText();
    const anchor=await diagram.getByRole("button",{name:"图形选项"}).elementHandle();
    await page.setViewportSize({width:445,height:475});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const headings=await reply.locator(".markdown h2").allTextContents();
    assert.deepEqual(headings,before.section.map(x=>x[0]));
    assert(await host.evaluate(e=>e.isConnected));
    assert(await anchor.evaluate(e=>e.isConnected));
    assert.equal(await diagram.locator(".diagram-transcript").innerText(),original);
    await page.setViewportSize({width:1707,height:904});
    await reply.evaluate(e=>e.scrollIntoView({block:"start"}));
    await page.reload();
    await diagram.waitFor();
    assert.equal(await reply.locator('[data-answer-page]').getAttribute("data-answer-page"),type);
    assert.equal(await diagram.locator("[data-diagram-edge]").count(),7);
  }
  if(process.env.YUNYI_DEFAULT_EVIDENCE) await page.screenshot({path:path.join(process.env.YUNYI_DEFAULT_EVIDENCE,type+"-1707.png"),animations:"disabled"});
  if (type === "baseline") return;
  await editor.fill("默认整页七张文字卡：不联网。分别分析七个独立的离线主题，只使用本轮虚构样例，每个主题保留说明。");
  await editor.press("Enter");
  const settled=page.getByRole("region",{name:"当前回答",exact:true}).locator('article[data-status="完成"][data-author="assistant"]').filter({hasText:"七个独立观察点均以本轮材料为准。"}).last();
  const textPage=settled.locator('[data-answer-page=model]');
  await textPage.waitFor();
  const cards=textPage.locator('[data-semantic-unit][data-semantic-role=content], [data-page-region=cards] > [data-page-block]');
  const handles=await cards.elementHandles();
  assert.equal(handles.length,7);
  for (const [width,height,expected] of [[1755,920,[3,3,1]],[1024,640,[2,2,2,1]],[445,475,[1,1,1,1,1,1,1]],[1755,920,[3,3,1]]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const rects=await cards.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
    const rows=[];
    for(const r of rects) {
      if(rows.length===0||Math.abs(r.top-rows.at(-1).y)>2)rows.push({y:r.top,count:0,right:0});
      const row=rows.at(-1);
      assert(r.left>=row.right-2 && r.right<=width+2 && r.left>=0);
      row.count++; row.right=r.right;
    }
    assert.equal(rows.reduce((sum,r)=>sum+r.count,0),7);
    assert.equal(Math.max(...rows.map(r=>r.count)),Math.max(...expected));
    assert.deepEqual(await textPage.locator("h2").allTextContents(),Array.from({length:7},(_,i)=>"主题 "+(i+1)));
    for(const el of handles)assert(await el.evaluate(n=>n.isConnected));
  }
  console.log("PASS 七张独立文字卡 3/2/1/3 列，8 节点 7 连线、来源、恢复与内容原序");
};
