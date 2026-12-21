const assert = require("node:assert/strict");
const path = require("node:path");
const evidence = process.env.YUNYI_VISUAL_SEMANTICS_EVIDENCE;
const reply = page => page.getByRole("region",{name:"当前回答",exact:true})
  .locator('article[data-author="assistant"][data-status="完成"]').last();
async function send(page,prompt,timeout=20000) {
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill(prompt);
  await editor.press("Enter");
  const done=reply(page);
  await done.waitFor({timeout});
  return done;
}
async function shot(page, tag) {
  if(evidence) await page.screenshot({path:path.join(evidence,tag+".png"),animations:"disabled"});
}
exports.controlled = async page => {
  await page.setViewportSize({width:1707,height:950});
  const done=await send(page,"视觉语义验收：只用虚构材料分析客流变化，按主题分别画四张折线图，数据用离线样例，不联网。");
  const cards=done.locator(".reply-chapter");
  await cards.nth(3).waitFor();
  assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.answerShell)),["card","light","open","card"]);
  assert.deepEqual(await done.locator(".reply-card-takeaway[data-answer-text-tone]").evaluateAll(nodes=>nodes.map(n=>n.dataset.answerTextTone)),["positive","adverse"]);
  const contrast=await done.locator('[data-answer-text-role="headline"] p').evaluate(n=>[parseFloat(getComputedStyle(n).fontSize),n.textContent.trim()]);
  assert(contrast[0]>19 && contrast[1]==="客流观测样例。");
  assert.equal(await cards.first().locator("[data-answer-footnote]").textContent(),"采样单位为人次。");
  assert.equal(await cards.first().locator('figure').count(),1);
  const plot=cards.first().getByRole("figure");
  const node=await plot.elementHandle();
  await plot.getByRole("button",{name:"图表选项"}).press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据"}).press("Enter");
  let fills=[];
  for (const colorScheme of ["light","dark"]) {
    await page.emulateMedia({colorScheme,reducedMotion:"reduce"});
    for (const width of [1707,1024,445]) {
      await page.setViewportSize({width,height:width===445?650:950});
      await page.evaluate(()=>new Promise(fn=>requestAnimationFrame(()=>requestAnimationFrame(fn))));
      const boxes=await cards.evaluateAll(nodes=>nodes.map(n=>{
        const {top,width}=n.getBoundingClientRect();
        return {top,width,over:n.scrollWidth-n.clientWidth,fill:getComputedStyle(n,"::before").backgroundColor};
      }));
      assert(boxes.every(box=>box.over<=2),JSON.stringify(boxes));
      if(width===445) assert(boxes.every((b,i)=>!i||b.top>boxes[i-1].top));
      if(width===1707) fills.push(boxes.slice(0,3).map(b=>b.fill));
      assert(await node.evaluate(el=>el.isConnected && !!el.querySelector("table")));
      await done.evaluate(el=>el.scrollIntoView({block:"start"}));

    }
  }
  assert.notEqual(fills[0][0],fills[0][1]); assert.notEqual(fills[0][0],fills[1][0]);
  await plot.getByRole("button",{name:"图表选项"}).press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据"}).press("Enter");
  for (const colorScheme of ["light","dark"]) {
    await page.emulateMedia({colorScheme,reducedMotion:"reduce"});
    for (const [width,height] of [[1707,950],[445,650]]) {
      await page.setViewportSize({width,height});
      await done.evaluate(el=>el.scrollIntoView({block:"start"}));
      await page.evaluate(()=>new Promise(fn=>requestAnimationFrame(()=>requestAnimationFrame(fn))));
      await shot(page,`controlled-${colorScheme}-${width}`);
    }
  }
  await page.emulateMedia({forcedColors:"active"});
  assert.equal(await cards.first().evaluate(n=>getComputedStyle(n,"::before").outlineStyle),"solid");
  console.log("PASS 三类材质、两种语义色、核心判断、说明下沉、明暗及高对比、窗宽往返保留原图及明细");
};
const cases = {
  pressure: "只用以下虚构数据，不联网。2023/2024/2025年：营收100/108/105亿元；净利润20/16/9亿元；经营现金流50/51/52亿元。请画三张折线图，每个指标各一张，同一页做经营简报。先讲最大的盈利风险，再用各自的图和文字说明，不推断未观察到的原因。",
  recovery: "只用以下虚构数据，不联网。2023/2024/2025年：营收100/105/110亿元；返工次数39/25/12次；净利润6/9/14亿元。请画三张折线图，每个指标各一张，同一页做经营简报。突出值得肯定的改善，解释为何返工次数下降与收入下降的意义不同。",
  compare: "只用以下虚构数据，不联网。2023/2024/2025年：甲公司订单15/19/26单；乙公司订单15/19/26单；甲公司投诉9/10/14次；乙公司投诉9/7/4次。请画四张折线图，每个指标各一张，同一页公平对比。说明增长相同但质量方向相反。",
  simple: "用一句话解释什么是毛利率。",
};
exports.live=async (page,timeout)=>{
  const mode=process.env.YUNYI_SEMANTICS_CASE || "pressure";
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1707,height:950});
  const done=await send(page,cases[mode],timeout);
  const details=await done.evaluate(el=>{
    const nodes=[...el.querySelectorAll("[data-answer-shell],[data-answer-text-role],[data-answer-text-tone]")];
    return {figures:el.querySelectorAll("figure").length, plan:el.querySelector(".reply-result")?.dataset.answerPage,
      selections:nodes.map(n=>({s:n.dataset.answerShell,t:n.dataset.answerTextTone,r:n.dataset.answerTextRole,txt:n.textContent.trim().slice(0,85)}))};
  });
  console.log("VISUAL_SEMANTICS_LIVE",JSON.stringify({mode,...details}));
  for (const [width,height] of [[1707,950],[1024,640],[445,650]]) {
    await page.setViewportSize({width,height});
    await done.evaluate(el=>el.scrollIntoView({block:"start"}));
    await page.evaluate(()=>new Promise(fn=>requestAnimationFrame(()=>requestAnimationFrame(fn))));
    await shot(page,`live-${mode}-${width}`);
  }
  if(mode==="simple") assert(!details.plan&&!details.figures&&!details.selections.length);
  else assert(details.figures>=2 && details.selections.some(x=>x.r==="headline"),JSON.stringify(details));
  console.log("PASS real model semantic composition",mode);
};
