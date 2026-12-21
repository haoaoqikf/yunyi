const assert = require("node:assert/strict");
const path = require("node:path");
const evidence = process.env.YUNYI_TEXT_AXES_EVIDENCE;

async function send(page, prompt, timeout=25000) {
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  await editor.fill(prompt);
  await page.getByRole("button",{name:"发送",exact:true}).click({timeout:10000});
  const result = page.getByRole("region",{name:"当前回答",exact:true})
    .locator('article[data-author="assistant"][data-status="完成"]').last();
  await result.waitFor({timeout});
  return result;
}
const style = locator => locator.evaluate(el => {
  const css = getComputedStyle(el);
  const unit = el.querySelector(".content-measure-unit");
  const bounds = el.getBoundingClientRect();
  const unitBounds = unit?.getBoundingClientRect();
  return {size:css.fontSize,weight:css.fontWeight,color:css.color,
    unit:unit?.textContent,within:unitBounds && unitBounds.right<=bounds.right+1,
    text:el.textContent.trim()};
});
async function shot(page,name) {
  if(evidence) await page.screenshot({path:path.join(evidence,name+".png"),animations:"disabled"});
}
exports.controlled = async page => {
  await page.setViewportSize({width:1440,height:900});
  const reply = await send(page,"文字四维验收：用模拟资料做个普通回答和静态原生图文卡，不联网。");
  const body = reply.locator('.body[data-text-role="metric"] > p');
  const panel = reply.locator('.panel-text[data-text-role="metric"]');
  await panel.waitFor();
  await body.waitFor();
  const warn = reply.locator('.panel-text[data-text-emphasis="medium"]');
  assert.equal(await warn.evaluate(el=>getComputedStyle(el).fontWeight),"600");
  const colors=[];
  for(const theme of ["light","dark"]) {
    await page.emulateMedia({colorScheme:theme,reducedMotion:"reduce"});
    for(const [width,height] of [[1440,900],[1024,640],[445,740]]) {
      await page.setViewportSize({width,height});
      await reply.evaluate(el=>el.scrollIntoView({block:"start"}));
      const a=await style(body), b=await style(panel);
      assert.deepEqual(a,b);
      assert.equal(a.text,"+128.60万元");
      assert.equal(a.unit,"万元");
      assert(a.within && parseFloat(a.size)>=24);
      assert.equal(a.weight,"700");
      if(width===1440) colors.push(a.color);
      if(width===1440 || width===445) await shot(page,`文字四维-${theme}-${width}`);
    }
  }
  assert.notEqual(colors[0],colors[1]);
  await page.emulateMedia({forcedColors:"active"});
  assert.equal((await style(body)).color,(await style(panel)).color);
  console.log("PASS 四维文字：正文/面板样式一致，字号字重独立、单位完整、三种窗口、明暗和强制配色");
};
exports.live = async (page,timeout) => {
  await page.setViewportSize({width:1440,height:900});
  const mode=process.env.YUNYI_TEXT_AXES_CASE||"panel";
  const prompt=mode==="answer"
    ? "只用以下合成数据，不联网：样例营收 2023 年100，2024 年110，2025 年124.8；利润2023 年20，2024 年21，2025 年18。画两张内置折线图，分别展示营收和利润。用一句短标题「扩张与盈利分化」作为开场，在整页 answer_page.presentation.t0 设置 role=title、tone=warning、size=xl、emphasis=strong。两张图各自说明，不要生成网页。"
    : "用一张云仪内置可交互面板讲解定速运动，不调用网页工具、不联网。画一张联动折线图，拖动速度滑杆时距离和轨迹同时变化。面板另外用一行 text 显示给定的基准距离「10米」（速度为每秒10米，经过1秒），写 role=metric、tone=accent、size=2xl、emphasis=strong，用作固定示例；实际速度和距离用联动指标。";
  const reply=await send(page,prompt,Math.min(timeout,120000));
  const metric=reply.locator(mode==="answer"?'.body[data-text-role="title"] > p':'.panel-text[data-text-role="metric"]');
  try { await metric.waitFor({timeout:4000}); }
  catch(error) {
    console.log("TEXT_AXES_MISSING", JSON.stringify(await reply.evaluate(el=>({
      text:el.innerText.slice(0,500),
      annotations:[...el.querySelectorAll("[data-text-role],[data-answer-text-tone]")].map(n=>n.dataset),
    }))));
    throw error;
  }
  const before=await style(metric);
  assert.equal(before.weight,"700"); assert(parseFloat(before.size)>=(mode==="answer"?20:24));
  if(mode==="panel") assert.equal(before.unit,"米");
  await reply.evaluate(el=>el.scrollIntoView({block:"start"}));
  await shot(page,"真实模型-"+mode);
  await page.setViewportSize({width:445,height:740});
  await reply.evaluate(el=>el.scrollIntoView({block:"start"}));
  if(mode==="panel") assert((await style(metric)).within);
  console.log("TEXT_AXES_LIVE", JSON.stringify({mode,style:before}));
};
