const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {samplePng}=require("./media-nodes.cjs");
async function send(page,prompt,timeout=30000) {
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const existing=page.locator('article[data-author="assistant"][data-status="完成"]');
  const old=await existing.count()?await existing.last().getAttribute("id"):null;
  await editor.fill(prompt);await editor.press("Enter");
  const answer=page.locator('article[data-author="assistant"][data-status="完成"]').last();
  await page.waitForFunction(prev=>[...document.querySelectorAll('article[data-author="assistant"][data-status="完成"]')].at(-1)?.id!==prev && !!document.querySelector('article[data-author="assistant"][data-status="完成"]'),old,{timeout});
  await answer.waitFor({timeout});
  return answer;
}
async function size(page,w,h,answer) {
  await page.setViewportSize({width:w,height:h});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await answer.evaluate(e=>e.closest(".thread").scrollTop=0);
}
async function shot(page,name) {
  const dir=process.env.YUNYI_VISUAL_EVIDENCE;
  if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});}
}
async function checkCompact(page,answer,{live=false}={}) {
  const rail=answer.locator(".reply-result");
  await rail.locator("table").first().waitFor();
  assert.equal(await rail.getAttribute("data-answer-composition"),"evidence");
  assert(await rail.getAttribute("data-card-rail")!==null);
  assert.equal(await rail.locator("table").count(),1,"no duplicate data tables");
  const table=rail.locator("table").first();
  const original=await table.elementHandle();
  const actual=await table.locator("tbody td").allTextContents();
  for (const value of ["57.6","47.3","52.1","42.2","73.0","69.2","67.9","68.8"]) assert(actual.some(x=>Number.parseFloat(x)===Number(value)),"missing original value "+value);
  for(const [w,h] of [[2048,1146],[1440,900],[1024,640],[445,475]]) {
    await size(page,w,h,answer);
    if(w===445) await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
    const geo=await table.evaluate(el=>{
      const rail=el.closest(".reply-result"), row=el.closest(".reply-markdown-region");
      const table=el.getBoundingClientRect(), shell=row?.getBoundingClientRect();
      const sibling=row?.querySelector('[data-content-kind="text"]')?.getBoundingClientRect();
      return {table:{x:table.x,y:table.y,w:table.width,h:table.height},shell:shell&&{x:shell.x,w:shell.width},
        sibling:sibling&&{x:sibling.x,y:sibling.y,w:sibling.width},rail:rail.clientWidth,overflow:rail.scrollWidth-rail.clientWidth};
    });
    console.log("CONTENT_LAYOUT",w,JSON.stringify(geo));
    assert(geo.overflow<=2,"must not overflow answer rail");
    if(w>=1440) {
      assert(geo.table.w < 900,"short table should not occupy the entire desktop");
      if(!live) assert(geo.sibling && geo.sibling.x>geo.table.x+geo.table.w-2 && Math.abs(geo.sibling.y-geo.table.y)<40,"related Markdown text must be adjacent at desktop width");
    }
    if(w===445 && geo.sibling) assert(geo.sibling.y>=geo.table.y+geo.table.h-4,"narrow reading order");
    assert(await original.evaluate(e=>e.isConnected));
    if([2048,445].includes(w)) await shot(page,(live?"真实模型":"隔离")+"-短表-"+w);
  }
}
exports.controlled=async page=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const short=await send(page,"统一内容短表验收，使用虚构数据，不联网。");
  await checkCompact(page,short);
  await page.emulateMedia({colorScheme:"light"});
  await size(page,1440,900,short);
  const wide=await send(page,"统一内容宽表验收，离线演示。");
  await wide.locator(".markdown-table").waitFor();
  assert.equal(await wide.locator("thead th").count(),12);
  assert.equal(await wide.locator("tbody td").count(),12);
  await size(page,445,475,wide);
  assert(await wide.locator(".markdown-table").evaluate(el=>el.scrollWidth>el.clientWidth));
  assert(await wide.locator(".reply-result").evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await shot(page,"隔离-宽表窄窗");
  await size(page,1440,900,wide);
  await page.locator('input[type=file][accept*="image"]').setInputFiles({name:"factory-sample.png",mimeType:"image/png",buffer:samplePng()});
  await page.locator(".attachment-draft img").waitFor();
  const image=await send(page,"统一内容图片验收，使用本轮图片，图文解释，不联网。");
  await image.locator('[data-content-kind="media"] img').waitFor();
  assert.equal(await image.locator("img").count(),1,"resource must be shown once");
  assert.equal(await image.locator(".reply-result").getAttribute("data-answer-composition"),"evidence");
  await shot(page,"隔离-图片图文");
  const plain=await send(page,"统一内容纯文验收，不联网。");
  assert.equal(await plain.locator(".reply-result").getAttribute("data-answer-composition"),"reading");
  assert.equal(await plain.locator(".reply-markdown-composition").count(),0);
  const literal=await send(page,"统一内容短表验收，保留原文格式，不联网。");
  await literal.locator("table").waitFor();
  assert.equal(await literal.locator(".reply-markdown-composition").count(),0,"literal format request must be respected");
  console.log("PASS Markdown table/image/general geometry, wide/narrow/theme, no duplicate, pure and original reading");
};
exports.live=async(page,timeout)=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const answer=await send(page,"仅使用如下虚构测试数据，不联网。版本 A / B / C / D，FrontierCode 分别为 57.6% / 47.3% / 52.1% / 42.2%，Terminal-Bench 分别为 73.0% / 69.2% / 67.9% / 68.8%。请比较版本表现，用正文中的 Markdown 表格展示完整原值（第一列指标，后四列依次 A、B、C、D），并给出对应的简短解读，不生成网页。",timeout);
  await checkCompact(page,answer,{live:true});
  assert.equal(await answer.locator("thead th").count(),5,"real model must deliver the requested five-column comparison");
  console.log("PASS real DeepSeek: complete compact table and analysis across widths");
};
