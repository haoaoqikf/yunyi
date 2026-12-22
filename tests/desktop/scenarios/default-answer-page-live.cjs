const assert=require("node:assert/strict");
const path=require("node:path");
const mode=process.env.YUNYI_DEFAULT_MODE||"simple";
const i=Number(process.env.YUNYI_DEFAULT_CASE||0);
const prompts={
 simple:[
   "把 good morning 译成中文。",
   "用一句话解释什么是等差数列。",
   "9 乘 7 等于多少？",
 ],
 text:[
   "只依据以下虚构材料，不联网。评价甲、乙、丙、丁四家虚构工作室的各自优势和风险：甲反馈快但常返工，乙交付稳定但启动慢，丙擅长难题却很难补人，丁扩张快但依赖单一客户。各给一个具体判断。",
   "不联网。分别解读四项虚构社区工程的效果：道路步行改善但仍缺夜间照明；图书馆藏书翻倍但座位未增加；公园树荫变多但入口过窄；车站换乘便捷但信号不清。指出各自最应该补什么。",
   "请分析以下四个互相独立的虚构产品实验，只用所给素材，不联网：甲增加导览，注册更顺畅但菜单仍难找；乙加搜索，查找时间缩短但筛选不全；丙加快捷键，老用户高效但新手没发现；丁改提示，错误下降但教程较长。给每个实验一个建议。",
 ],
 rich:[
   "围绕以下离线虚构材料做研究小结，不联网。画一张流程图：确定方向→收集反馈→完成验证→调整分工→开始试运行→记录问题→复核变化→交付结果。另请解读这七个方面：初始目标、反馈范围、变更边界、小范围试运行、复核标准、例外情况、交付回看。每个方面给一条建议。",
   "不联网。基于虚构材料做一份经营分析。画一张折线图：甲企业 2023/2024/2025 新订单分别为 17、26、28。再分析获客、回款、产能、质量四个观察点，交代只有订单值时哪些还不能下结论。",
   "用虚构材料分析交付过程，不联网。画一张流程图：需求登记→初步分类→可复用就走标准工具／其余转人工→两路汇到复核→交付。再讲清风险边界、质量核对、用户反馈、责任归属。每个主题给一个短例子。",
 ],
};
exports.desktopCompositionLive=async (page,timeout)=>{
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1755,height:920});
  const region=page.getByRole("region",{name:"当前回答",exact:true});
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill(prompts[mode][i]);
  const start=Date.now();
  await editor.press("Enter");
  let first=null;
  const firstText=region.locator('article[data-author="assistant"] .markdown').first().waitFor({timeout}).then(()=>{first=Date.now()-start}).catch(()=>{});
  const done=region.locator('article[data-author="assistant"][data-status="完成"]').last();
  await done.waitFor({timeout});
  const total=Date.now()-start;
  await firstText;
  assert(first!==null,"first readable content must be observable during the same reply");
  const measurements=[];
  for(const [w,h] of [[1755,920],[1024,640],[445,475],[1755,920]]){
    await page.setViewportSize({width:w,height:h});
    await done.evaluate(e=>e.scrollIntoView({block:"start"}));
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const value=await done.evaluate(e=>{
      const box=n=>{let b=n.getBoundingClientRect();return {left:Math.round(b.left),right:Math.round(b.right),top:Math.round(b.top),bottom:Math.round(b.bottom)}};
      const panel=e.querySelector('[data-answer-page]');
      return {plan:panel?.getAttribute('data-answer-page'), reason:panel?.getAttribute('data-answer-page-reason'),regions:[...e.querySelectorAll('[data-page-region]')].map(n=>[n.getAttribute('data-page-region'),n.getAttribute('data-page-region-source')]),
        cells:[...e.querySelectorAll('[data-page-block]')].map(n=>({id:n.getAttribute('data-page-block'),...box(n)})),
        grid:e.querySelector(".reply-result")?.getBoundingClientRect().width,
        sections:[...e.querySelectorAll('h2,h3')].map(h=>({label:h.textContent.slice(0,60),...box(h)})),
        visual:[...e.querySelectorAll('.panel-diagram,.panel-chart')].map(n=>box(n)),nodes:e.querySelectorAll('[data-diagram-node]').length};
    });
    measurements.push({width:w,...value});
    if(process.env.YUNYI_DEFAULT_EVIDENCE && measurements.length!==4) await page.screenshot({path:path.join(process.env.YUNYI_DEFAULT_EVIDENCE,mode+"-"+i+"-"+w+".png"),animations:"disabled"});
  }
  console.log("DEFAULT_LIVE",JSON.stringify({mode,i,first,total,measurements}));
  if(mode==="simple"){
    assert(measurements.every(x=>!x.plan&&x.visual.length===0),"short direct text must bypass page layout");
  } else {
    assert(measurements.every(x=>x.plan==="model"),"model must author a valid plan in the same turn");
    assert(measurements[0].cells.length>=4,"response must declare independent semantic blocks");
    const open=measurements[0].cells;
    assert(open.some((a,j)=>open.slice(j+1).some(b=>a.right<=b.left+2&&a.top<b.bottom&&b.top<a.bottom)),"wide screen must actually share a row");
    if(mode==="text")assert(measurements.every(x=>x.visual.length===0));
    else assert(measurements.every(x=>x.visual.length===1));
  }
  console.log("PASS live default page",mode,i);
};
