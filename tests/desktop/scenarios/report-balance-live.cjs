const assert=require("node:assert/strict");
const {measure,shot,settle}=require("./report-balance.cjs");
const mode=process.env.YUNYI_BALANCE_MODE||"cards";
const base="请画一张流程图并解释。只用这份离线虚构材料。图以纵向为主。图中要有七个不同节点：拆分岗位任务、判断能否标准化、工具接管、人继续判断和担责、岗位重组、成本下降和需求变化、新任务出现。判断后分成工具接管和人工判断两路，再汇到岗位重组，然后顺序走到最后。";
const request= mode==="caption" ? base+"图边只给一句解释，除此之外不用补充正文。" :
  base+"我想看懂为什么分成这两路、又如何汇到岗位重组。解释放在相应的图旁边，可以有几个短小的观点，宽窗下优先用好右边空间。最后讲清两块可以独立阅读的内容：「常见误读」与「应对办法」，每块给一个具体例子。没有其他数据，别补真实的研究和数字。";
exports.desktopCompositionLive=async(page,timeout)=>{
 await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
 await page.setViewportSize({width:1440,height:900});
 const editor=page.getByRole("textbox",{name:"消息",exact:true});
 const region=page.getByRole("region",{name:"当前回答",exact:true});
 await editor.fill(request); const start=Date.now(); await editor.press("Enter");
 const reply=region.locator('article[data-author="assistant"][data-status="完成"]').last();
 await reply.waitFor({timeout});
 const done=Date.now()-start;
 const measured=[];
 for(const [width,height] of [[1440,900],[1024,640],[445,475]]){
   await page.setViewportSize({width,height});
   await reply.evaluate(e=>e.scrollIntoView({block:"start"}));await settle(page);
   measured.push({width,...await measure(reply)});
   await shot(page,"live-"+mode+"-"+width);
   if(mode==="cards" && await reply.locator('[data-answer-region="analysis"]').count()){
     await reply.locator('[data-answer-region="analysis"]').evaluate(e=>e.scrollIntoView({block:"end"})); await settle(page);
     await shot(page,"live-"+mode+"-analysis-"+width);
   }
 }
 const appearance=await reply.evaluate(e=>({companion:e.querySelector("[data-figure-companion]")?.getAttribute("data-figure-companion"),
   points:[...e.querySelectorAll(".reply-card-point")].map(x=>x.textContent.trim()), excerpt:e.innerText.slice(0,210)}));
 console.log("BALANCE_LIVE",JSON.stringify({mode,done,appearance,measured}));
 assert(measured.every(x=>x.flows===1&&x.nodeCount===7&&!x.overflow), "one seven-node decision chart across viewports");
 if(process.env.YUNYI_BALANCE_OBSERVE==="1") return;
 assert.equal(appearance.companion,mode==="cards"?"commentary":"caption");
 if(mode==="cards"){
   assert(appearance.points.length>=2);
   assert.equal(measured[0].layout,"cards");
   assert(measured[0].note.x>=measured[0].figure.right-2,"wide composition must put interpretation beside the plot without overlap");
   assert(measured[2].note.x<measured[2].figure.x+6 && measured[2].note.bottom<=measured[2].figure.top+2,"narrow composition must stack in reading order");
   const [a,b]=measured[0].headings.filter(h=>h.level==="H2");
   assert(a&&b&&b.x>a.x);
 } else {
   assert(measured[0].note.x<measured[0].figure.right);
 }
 console.log("PASS live branch with balanced "+mode);
};
