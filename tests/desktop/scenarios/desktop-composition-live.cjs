const assert = require("node:assert/strict");

exports.desktopCompositionLive = async (page, timeout) => {
  const intent = process.env.YUNYI_DESKTOP_COMPOSITION_INTENT;
  assert(["explain","compare","focus","comparison","evidence","overview","radial","reading"].includes(intent));
  await page.setViewportSize({width:1440,height:900});
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const prefix = "只用以下虚构数据，不联网。2023/2024/2025年：营收100/120/130亿元，净利润20/18/14亿元，现金流25/22/19亿元。请画三张折线图，每个指标各一张，放在同一个分析章节。图名用营收、净利润、现金流。";
  const queries = {
    focus: "先讲最值得关注的利润，营收和现金流只用于佐证。用一个主图和旁边的证据表达。",
    comparison: "我希望同等重视三个变化，逐一横向对照它们的走势和口径。",
    evidence: "写两段完整分析让我边读边看与正文对应的三张证据图，不要把所有解释统一放在图后。",
    overview: "给我一个一眼可以扫完的经营总览，优先突出营收，另外两个指标只做概览。",
    radial: "先提出一个居中的核心判断，在左右和下方放三条相互独立的证据，用中心辐射布局。",
    reading: "严格按正常阅读顺序，把三个图作为连续论述的证据逐张纵向展示，用开放式阅读骨架。",
  };
  const prompt = queries[intent] ?? (intent === "explain"
    ? "重点讲净利润为什么值得关注。让利润图明显大于另外两图，短解释放在利润图旁边，先说判断再给证据；完整说明放在图组之后。"
    : "比较三项指标变化方向，三项地位相同。三个图按同等面积在同一排比较，解释放在下面。先用一句话给总体判断。");
  const limit = Math.min(timeout,100000);
  await editor.fill(prefix + prompt);
  const t0=Date.now();
  await editor.press("Enter");
  const result = page.getByRole("region",{name:"当前回答",exact:true});
  const firstWords = result.locator(".markdown p").first().waitFor({timeout:limit}).then(()=>Date.now()-t0).catch(()=>null);
  const firstChart = result.locator(".panel-chart").first().waitFor({timeout:limit}).then(()=>Date.now()-t0).catch(()=>null);
  const reply = page.locator('article[data-author="assistant"][id^="msg-"][data-status="完成"]').last();
  const charts = reply.locator(".panel-chart");
  try { await charts.nth(2).waitFor({timeout:limit}); } catch (error) {
    console.error("DESKTOP_COMPOSE_INCOMPLETE", JSON.stringify({intent, status:await result.locator("article").last().getAttribute("data-status"), preview:(await result.innerText()).slice(-700)}));
    throw error;
  }
  const done = Date.now()-t0;
  const canvas = reply.locator('[data-figure-layout="composition"]').first();
  console.log("DESKTOP_COMPOSE",JSON.stringify({intent,text:await firstWords,chart:await firstChart,done,layouts:await reply.locator(".reply-section-figures").evaluateAll(els=>els.map(el=>el.dataset.figureLayout))}));
  await canvas.waitFor({timeout:2000});
  if (queries[intent]) assert.equal(await canvas.getAttribute("data-layout-skeleton"),intent);
  if (intent === "evidence") assert(await canvas.locator("[data-composition-reading] .markdown p").count() >= 1);
  const geometry = await canvas.locator(":scope > [data-chart-slot]").evaluateAll(els=>els.map(e=>{
    const {x,y,width,height}=e.getBoundingClientRect();
    return {title:e.dataset.chartSlot,x,y,width,height};
  }));
  console.log("DESKTOP_COMPOSE_GEOMETRY",JSON.stringify({intent,geometry}));
  const profit = geometry.find(g=>/净利/.test(g.title));
  assert(profit,JSON.stringify(geometry));
  if (["explain","focus"].includes(intent)) {
    if (await canvas.getAttribute("data-viewport-focus") !== null) {
      const supporting = await canvas.locator('[data-focus-role="support"]').getAttribute("data-chart-slot");
      const later = await canvas.locator('[data-focus-role="later"]').getAttribute("data-chart-slot");
      const first = geometry.find(g=>g.title===supporting), next = geometry.find(g=>g.title===later);
      assert(first && next && profit.width > first.width*1.15 && next.y >= Math.max(first.y + first.height, profit.y + profit.height) - 2,JSON.stringify(geometry));
    } else {
      assert(geometry.filter(g=>g!==profit).every(g=>profit.width > g.width*1.15 || profit.height > g.height*1.3),JSON.stringify(geometry));
    }
    assert.equal(await canvas.locator("[data-composition-reading]").count(),1);
  } else if (["compare","comparison"].includes(intent)) {
    assert(geometry.every(g=>Math.abs(g.y-geometry[0].y)<3 && Math.abs(g.width-geometry[0].width)<3),JSON.stringify(geometry));
  }
  if (process.env.YUNYI_COMPOSITION_SHOT) {
    await reply.evaluate(el=>el.scrollIntoView({block:"start"}));
    await page.screenshot({path:process.env.YUNYI_COMPOSITION_SHOT,animations:"disabled"});
  }
  const readings=[];
  for (const chart of await charts.all()) {
    await chart.getByRole("button",{name:"图表选项",exact:true}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    readings.push((await chart.getByRole("table").getByRole("cell").allTextContents()).map(value=>Number.parseFloat(value.replace(/[,，]/g,""))));
  }
  for (const values of [[100,120,130],[20,18,14],[25,22,19]]) assert(readings.some(row=>values.every(v=>row.includes(v))),JSON.stringify(readings));
  console.log("PASS desktop AI composition original values",intent);
};
