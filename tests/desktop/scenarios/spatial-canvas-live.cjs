const assert = require("node:assert/strict");
const fs = require("node:fs");

exports.spatialCanvasLive = async (page, timeout) => {
  await page.setViewportSize({width:1440,height:900});
  const sender = page.getByRole("textbox", {name:"消息", exact:true});
  await sender.fill("这是虚构的公司财报，只依据下面的数据，不联网，不用网页。2023/2024/2025年：营收100/120/130亿元；净利润20/18/14亿元；经营现金流25/22/19亿元。请用三张内置折线图回答：规模在增长，为什么不能说经营质量变好了？在屏幕上方用一句话给结论，三张证据组织在同一屏内，下面补充两小段解释及说明数据为演示数据。");
  const start = Date.now();
  await sender.press("Enter");
  const reply = page.locator('article[data-author="assistant"][id^="msg-"][data-status="完成"]').last();
  const result = page.locator('[data-answer-composition]');
  const limit = Math.min(timeout, 110000);
  const tText = result.locator(".markdown p").first().waitFor({timeout:limit}).then(()=> Date.now() - start);
  const tChart = result.getByRole("button",{name:"图表选项",exact:true}).first().waitFor({timeout:limit}).then(()=> Date.now() - start);
  let done;
  try {
    await reply.locator(".panel-chart").nth(2).waitFor({timeout:limit});
    await reply.locator(".panel-chart").first().waitFor({timeout:limit});
    done = Date.now() - start;
  } finally {
    tText.catch(()=>{}); tChart.catch(()=>{});
  }
  console.log("SPATIAL_LIVE",JSON.stringify({textMs:await tText,chartMs:await tChart,doneMs:done,layout:await reply.locator(".reply-section-figures").evaluateAll(nodes=>nodes.map(n=>n.dataset.figureLayout))}));
  if (!process.env.YUNYI_AUTO_BASELINE_SOURCE) {
    await reply.getByRole("group", {name:"核心证据总览",exact:true}).waitFor({timeout:3000});
    if (process.env.YUNYI_SPATIAL_LIVE_SHOT) await page.screenshot({path:process.env.YUNYI_SPATIAL_LIVE_SHOT});
  }
  const expected = [[100,120,130],[20,18,14],[25,22,19]];
  const found = [];
  for (const figure of await reply.locator(".panel-chart").all()) {
    await figure.getByRole("button",{name:"图表选项",exact:true}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    found.push((await figure.getByRole("table").getByRole("cell").allTextContents())
      .map(value=>Number.parseFloat(value.replace(/[,，]/g,""))));
  }
  for (const values of expected) assert(found.some(row=>values.every(value=>row.includes(value))),JSON.stringify(found));
  fs.writeSync(1, "PASS original financial values\n");
};
