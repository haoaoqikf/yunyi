const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
async function send(page,prompt,timeout=30000) {
 const existing=page.locator('article[data-author="assistant"][data-status="完成"]');
 const old=await existing.count()?await existing.last().getAttribute("id"):null;
 const input=page.getByRole("textbox",{name:"消息",exact:true});await input.fill(prompt);await input.press("Enter");
 await page.waitForFunction(prev=>{const last=[...document.querySelectorAll('article[data-author="assistant"][data-status="完成"]')].at(-1);
   return last && last.id!==prev;},old,{timeout});
 return page.locator('article[data-author="assistant"][data-status="完成"]').last();
}
async function check(page,answer,name,{live=false}={}) {
 const timeline=answer.locator(".panel-timeline").first();
 try {await timeline.waitFor({timeout:30000});} catch(error){console.log("TIMELINE_RESPONSE", (await answer.innerText()).slice(0,1600));throw error;}
 const dates=["2026-01-01","2026-02-01","2026-03-01","2026-04-01","2026-05-01"];
 const initial=await timeline.elementHandle();
 assert.equal(await timeline.locator(".panel-timeline-item").count(),5);
 for(const date of dates) assert((await timeline.innerText()).includes(date),date);
 for(const [w,h] of [[1845,2048],[1440,900],[1024,640],[445,475]]){
   await page.setViewportSize({width:w,height:h});
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   const result=await answer.locator(".reply-result").evaluate(el=>{
     const box=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
     const timeline=el.querySelector(".panel-timeline"), region=timeline.closest(".reply-page-region,.reply-semantic-unit");
     const peers=region?.closest(".reply-semantic-page");
     const text=region?.querySelector(".reply-page-text")??(peers&&[...peers.querySelectorAll(".reply-semantic-unit[data-semantic-role=content]")].filter(n=>n!==region)
       .map(n=>n.querySelector(".reply-page-text")).filter(Boolean).sort((a,b)=>Math.abs(a.getBoundingClientRect().top-timeline.getBoundingClientRect().top)-Math.abs(b.getBoundingClientRect().top-timeline.getBoundingClientRect().top))[0]);
     return {mode:el.dataset.answerPage,document:el.dataset.pageDocument,reason:el.dataset.answerPageReason,
       rail:box(el),overflow:el.scrollWidth-el.clientWidth,text:text&&box(text),timeline:box(timeline),region:region?.dataset.pageRegion??(peers?"semantic":undefined),
       regions:[...el.querySelectorAll("[data-page-region]")].map(x=>x.dataset.pageRegion)};
   });
   console.log("TERMINAL_LAYOUT",name,w,JSON.stringify(result));
   assert(result.overflow<=2,"answer must not overflow");
   assert(result.mode && !result.document,"unbound evidence must not fall back to document");
   if(name==="模型有效布局") assert.equal(result.mode,"model","valid model plan must be preserved");
   if(name==="章节卡声明修复") assert.equal(result.mode,"mixed");
   if(name==="缺省布局"||name==="线性声明修复") {
     assert.equal(result.mode,"fallback");
     assert.equal(result.reason,name==="缺省布局"?"missing":"coverage");
   }
   if(w>=1440){
     assert(result.text&&["main","group","cards","semantic"].includes(result.region)&&Math.min(result.timeline.x+result.timeline.w,result.text.x+result.text.w)<=Math.max(result.timeline.x,result.text.x)+2,"wide evidence and text should compose side-by-side");
     assert(Math.abs(result.timeline.y-result.text.y)<130,"wide evidence and explanation should begin together");
     assert(result.timeline.w<900,"timeline must retain intrinsic width");
   }
   if(w===445 && result.text) assert(result.timeline.y>=result.text.y+result.text.h-2||result.text.y>=result.timeline.y+result.timeline.h-2,"narrow contents stack");
   assert(await initial.evaluate(e=>e.isConnected),"preserve mounted timeline");
   if(w===1845||w===445){
     const dir=process.env.YUNYI_VISUAL_EVIDENCE;if(dir){fs.mkdirSync(dir,{recursive:true});
     await answer.evaluate(e=>e.closest(".thread").scrollTop=0);
     await page.screenshot({path:path.join(dir,name+"-"+w+".png"),animations:"disabled"});}
   }
 }
 if(!live) assert((await answer.innerText()).includes("来源：隔离演示材料。"));
}
exports.controlled=async page=>{
 await page.getByText("本地核心已连接",{exact:true}).waitFor();
 await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
 for(const [prompt,name] of [["时间线布局隔离复现，请使用虚构数据且不联网。","缺省布局"],["时间线布局线性声明，请使用虚构数据且不联网。","线性声明修复"],["时间线布局对照实验，请使用虚构数据且不联网。","模型有效布局"],["时间线布局章节卡声明，请使用虚构数据且不联网。","章节卡声明修复"]]){
   await page.setViewportSize({width:1845,height:2048});
   const answer=await send(page,prompt);
   await check(page,answer,name);
 }
};
exports.live=async(page,timeout)=>{
 await page.getByText("本地核心已连接",{exact:true}).waitFor();
 await page.setViewportSize({width:1845,height:2048});await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
 const answer=await send(page,"仅使用虚构演示数据，不联网，不生成文件。假设某项目五个阶段：2026-01-01 立项、2026-02-01 方案、2026-03-01 验证、2026-04-01 联调、2026-05-01 交付。请直接调用 deliver_visual 工具，title 为项目里程碑，layout 使用 type=timeline、items 字段，逐项保留上述五个完整日期。再用正文分析时间安排、风险和验收三个方面，组织为同一桌面图文界面。不联网，不写文件，不生成网页。",timeout);
 await check(page,answer,"真实模型", {live:true});
};
