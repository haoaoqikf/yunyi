const {expandFigure} = require("../support/figure-menu.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function semanticComparison(page, editor, shot) {
  await editor.fill("语义排版验收：同口径与解释");
  await editor.press("Enter");
  const reply = page.locator('article[data-status="完成"][data-author="assistant"]').last();
  const group = reply.locator('[data-shared-scale="true"]');
  await group.getByText("统一纵轴刻度", {exact:true}).waitFor();
  const charts = group.getByRole("figure");
  const first = charts.nth(0);
  const second = charts.nth(1);
  await first.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const table = first.getByRole("table");
  await table.waitFor();
  const selected = table.getByRole("button",{name:/选择.*Q2.*20/});
  await selected.click();
  assert.equal(await selected.getAttribute("aria-pressed"),"true");
  const original = await first.elementHandle();
  const measure = async () => Promise.all([first.boundingBox(),second.boundingBox()]);
  let [a,b] = await measure();
  assert(a.x < b.x && Math.abs(a.y-b.y) < 2 && Math.abs(a.width-b.width) < 2);
  const explanation = reply.locator('[data-figure-layout="lead"]').filter({hasText:"现金流逐期改善。"});
  await explanation.waitFor();
  await reply.getByText("完整分析：回款周期和采购节奏仍需结合原表核对。",{exact:true}).waitFor();
  assert.equal(await reply.locator('[data-figure-layout="reading"] [data-chart-slot="净利率"]').count(),1);
  await group.evaluate(el=>el.scrollIntoView({block:"start"}));
  await shot("语义对照-宽窗.png");
  await page.setViewportSize({width:760,height:900});
  await page.waitForFunction(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length === 1, await group.elementHandle());
  await page.setViewportSize({width:430,height:900});
  [a,b] = await measure();
  assert(Math.abs(a.x-b.x)<2 && a.y < b.y);
  assert(await table.isVisible());
  assert.equal(await selected.getAttribute("aria-pressed"),"true");
  await shot("语义对照-窄窗.png");
  await page.setViewportSize({width:1440,height:960});
  [a,b] = await measure();
  assert(a.x < b.x && Math.abs(a.y-b.y)<2);
  assert(await original.evaluate(el=>el.isConnected && el.querySelector("table")?.textContent?.includes("20")));
  assert.equal(await selected.getAttribute("aria-pressed"),"true");
  console.log("PASS 同口径共享刻度、短结论与长文分层、宽中窄往返保留图和明细");
}


async function chartReadoutReturn(page, editor, reading, shot) {
  const send = async text => {
    await editor.fill(text);
    await editor.press("Enter");
  };
  const chart = reading.locator('article[data-status="完成"] figure[data-chart-kind="bar"]');
  const table = chart.getByRole("table");
  const data = () => page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true});
  const menu = () => chart.getByRole("button",{name:"图表选项",exact:true}).click();
  const expectValues = async () => {
    await table.waitFor();
    const cells = await table.getByRole("cell").allTextContents();
    for (const value of ["甲","10","乙","20","丙","30"]) assert(cells.includes(value), "明细原值不应改变：" + cells);
  };
  await page.setViewportSize({width:1024,height:640});
  await send("画柱状图：甲 10、乙 20、丙 30，只用这些数值，不联网。");
  await chart.waitFor();
  const replyId = await chart.locator("xpath=ancestor::article").getAttribute("id");
  await menu();
  await data().click();
  await expectValues();
  const graph = await chart.elementHandle();
  await send("展开这张图");
  await reading.locator("[data-figure-width=wide] figure[data-chart-kind=bar]").waitFor();
  assert.equal(await page.locator("aside.resource-panel[data-figure]:visible").count(),0);
  assert(await graph.evaluate(el=>el.isConnected && !!el.querySelector("table")));
  await expectValues();

  await send("甲和丙相差多少？");
  await reading.getByText("甲和丙相差 20。",{exact:true}).waitFor();
  await chart.waitFor({state:"detached"});
  await send("回到刚才");
  await chart.waitFor();
  assert.equal(await chart.locator("xpath=ancestor::article").getAttribute("id"),replyId);
  await expectValues();
  await shot("16-回到刚才保留柱图明细.png");
  console.log("PASS 1024×640 柱图原位放宽、追问 20、回到原回答明细仍打开");
}

async function visualWorkspace(page, data) {
  if (process.env.YUNYI_CROSS_DEVICE_SEMANTICS === "1") return require("./semantic-cross-device.cjs").controlled(page);
  if (process.env.YUNYI_BALANCE_LAYOUT === "1") return require("./layout-balance.cjs").controlled(page);
  if (process.env.YUNYI_TERMINAL_LAYOUT === "1") return require("./timeline-audit.cjs").controlled(page);
  if (process.env.YUNYI_UNIFIED_CONTENT === "1") return require("./unified-content.cjs").controlled(page);
  if (process.env.YUNYI_NATIVE_CONTROLS === "1") return require("./native-controls.cjs").controlled(page);
  if (process.env.YUNYI_HTML_ESCAPE === "1") return require("./html-escape.cjs").controlled(page);
  if (process.env.YUNYI_MEDIA_NODES === "1") return require("./media-nodes.cjs").controlled(page);
  if (process.env.YUNYI_TEXT_AXES === "1") return require("./text-axes.cjs").controlled(page);
  if (process.env.YUNYI_VISUAL_SEMANTICS === "1") return require("./visual-semantics.cjs").controlled(page);
  if (process.env.YUNYI_CHAPTER_PAGE === "1") return require("./chapter-page.cjs").chapterPage(page);
  if (process.env.YUNYI_DEFAULT_PAGE_STREAM === "1") return require("./default-page-progressive.cjs").progressivePage(page,data);
  if (process.env.YUNYI_DEFAULT_PAGE_BASELINE === "1") return require("./default-page-proof.cjs").baseline(page, data);
  if (process.env.YUNYI_REPORT_BALANCE === "1") return require("./report-balance.cjs").reportBalance(page);
  if (process.env.YUNYI_COMPOSABLE_PANEL === "1") return require("./composable-panel.cjs").composablePanel(page,data);
  if (process.env.YUNYI_REPORT_REGIONS === "1") return require("./report-regions.cjs").reportRegions(page,data);
  if (process.env.YUNYI_SPATIAL_COMPOSITION_ONLY === "1") return require("./spatial-composition.cjs").spatialComposition(page);
  if (process.env.YUNYI_LAYOUT_SKELETONS_ONLY === "1") return require("./spatial-composition.cjs").layoutSkeletons(page);
  if (process.env.YUNYI_ANSWER_DOCUMENT === "1") return require("./answer-document.cjs").answerDocument(page);
  if (process.env.YUNYI_COGNITIVE_COMPOSITION === "1") return require("./cognitive-composition.cjs").cognitiveComposition(page);
  if (process.env.YUNYI_VIEWPORT_FOCUS === "1") return require("./viewport-focus.cjs").viewportFocus(page);
  if (process.env.YUNYI_SPATIAL_CANVAS_ONLY === "1") return require("./spatial-canvas.cjs").spatialCanvas(page);
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const editor = page.getByRole("textbox", {name:"消息"});
  const reading = page.getByRole("region", {name:"当前回答", exact:true});
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  const composer = page.locator(".composer");
  const frame = async () => composer.evaluate(el => {
    const {x,width,bottom} = el.getBoundingClientRect();
    return [x,width,bottom,getComputedStyle(el).backgroundColor];
  });
  const composition = "[data-answer-composition]";
  const screenshots = process.env.YUNYI_VISUAL_EVIDENCE;
  async function shot(name) {
    if (!screenshots) return;
    fs.mkdirSync(screenshots, {recursive:true});
    await editor.blur();
    await page.screenshot({path:path.join(screenshots,name),animations:"disabled"});
  }
  if (process.env.YUNYI_CHART_READOUT_ONLY === "1") return chartReadoutReturn(page,editor,reading,shot);
  if (process.env.YUNYI_SEMANTIC_COMPARE_ONLY === "1") return semanticComparison(page,editor,shot);
  await page.getByRole("heading",{name:"今天想做什么？"}).waitFor();
  const shell = await frame();
  assert(shell[2] >= 910, "待命输入框与阅读输入框共用底部位置");
  await shot("01-待命.png");
  const mark = page.locator(".welcome-mark .ds-brand-mark");
  const send = composer.locator("button.primary");
  const background = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(await background(mark),"rgb(108, 82, 163)","待命标志使用云紫品牌墨色");
  await editor.fill("配色预检");
  assert.equal(await background(send),"rgb(0, 113, 227)","发送沿用交互蓝");
  await editor.press("Tab");
  assert(await send.evaluate(el=>el.matches(":focus-visible")),"发送按钮保留键盘可见焦点");
  await page.emulateMedia({colorScheme:"dark"});
  assert.equal(await background(mark),"rgb(183, 166, 239)","深色品牌墨色单独适配");
  assert.equal(await background(send),"rgb(102, 178, 255)");
  await shot("01b-待命-深色.png");
  await page.emulateMedia({forcedColors:"active"});
  assert.notEqual(await background(mark),"rgb(183, 166, 239)","强制颜色下标志使用系统色");
  await page.emulateMedia({colorScheme:"light",forcedColors:"none"});
  await editor.fill("");
  await editor.blur();
  await editor.fill("什么是护城河？");
  await editor.press("Enter");
  await reading.getByRole("heading",{name:"什么是护城河？"}).waitFor();
  assert.deepEqual(await frame(),shell,"纯文字回答保持输入框位置与材质");
  const plain = reading.locator(composition);
  assert.equal(await plain.count(),1,"纯文字使用同一个回答编排根");
  assert.equal(await plain.locator(".panel-group,.reply-chart-slot").count(),0,"普通说明不套卡片或图表工作区");
  const longParagraph = plain.locator(".body.markdown > p").nth(1);
  const proseStyle = await longParagraph.evaluate(el=>{
    const css = getComputedStyle(el);
    return {width:el.clientWidth, rail:el.parentElement.clientWidth,
      size:parseFloat(css.fontSize), leading:parseFloat(css.lineHeight)};
  });
  assert(proseStyle.width < proseStyle.rail && proseStyle.width / proseStyle.size <= 40.5,
    "只收窄中文正文，宽屏最多约 40 字，阅读区域继续独立");
  assert(proseStyle.leading / proseStyle.size >= 1.7,"长文留出足够行距");
  await shot("02-纯文字.png");
  await page.setViewportSize({width:768,height:960});
  await page.evaluate(() => {document.documentElement.style.fontSize="200%";});
  await page.emulateMedia({colorScheme:"dark"});
  await page.waitForFunction(el=>getComputedStyle(el).fontSize==="32px", await longParagraph.elementHandle());
  assert(await longParagraph.evaluate(el=>el.scrollWidth <= el.clientWidth + 1),
    "放大文字到两倍后可以纵向阅读，不发生横向溢出");
  await longParagraph.scrollIntoViewIfNeeded();
  await shot("08-纯文字-深色放大.png");
  await page.evaluate(() => {document.documentElement.style.fontSize="";});
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({colorScheme:"light"});

  for (const [text, expected] of [
    ["周一12单、周二18单、周三24单，画柱状图，不联网。", [[12,18,24]]],
    ["用柱状图展示订单：周一12单、周二18单；用折线图展示退款：周一0单、周二2单。", [[12,18],[0,2]]],
  ]) {
    const previous = await reading.locator('article[data-author=assistant][id^="msg-"]').count()
      ? await reading.locator('article[data-author=assistant][id^="msg-"]').last().getAttribute("id") : null;
    const t = Date.now();
    await editor.fill(text);
    await editor.press("Enter");
    const result = reading.locator('article[data-author=assistant][data-status="完成"]' + (previous ? ':not(#'+previous+')' : '')).last();
    await result.getByText("按给定数据绘制。", {exact:true}).waitFor();
    const chartResult = result.locator(composition);
    assert.equal(await chartResult.count(),1,"单图和双图使用同一个回答编排根");
    const plots = chartResult.locator(".panel-chart");
    await plots.nth(expected.length-1).waitFor();
    assert.equal(await plots.count(), expected.length);
    assert.equal(await result.getByLabel("图表工作区", {exact:true}).count(), 0);
    if (expected.length === 1) await shot("02b-单图结果.png");
    console.log("PASS direct chart visible", expected.length, Date.now()-t, "ms");
    for (const [i, numbers] of expected.entries()) {
      const fig = plots.nth(i);
      await fig.locator("[aria-label=图表选项]").click();
      await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
      const values = (await fig.getByRole("table").getByRole("cell").allTextContents())
        .map(value=>Number.parseFloat(value.replace(/[，,]/g,"")));
      for (const number of numbers) assert(values.includes(number), "直接图数据不符: "+number);
    }
  }
  await editor.fill("分析一下经营质量，先说结论，再比较营收、利润和经营现金流。");
  await editor.press("Enter");
  const grid = page.getByRole("region", {name:"当前回答", exact:true}).locator("[data-figure-plan]");
  await grid.locator(".reply-chart-placeholder").nth(2).waitFor();
  assert.equal(await grid.getAttribute("data-figure-gallery"),null,"普通图组不因为有三张图而变成全宽工作区");
  const queued = await grid.locator("[data-chart-slot]").evaluateAll(els=>els.map(e=>{
    const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width};
  }));
  assert(queued[2].y > queued[1].y && queued[1].y > queued[0].y && queued[2].width === queued[0].width,
    "未指定布局的三张图共用阅读宽度，首图不强行占主位");

  assert.equal(await grid.locator(".panel-chart").count(), 0);
  await page.getByText("目前可核对的是营收。", {exact:true}).waitFor();
  await grid.locator('[data-chart-slot="营收"]').evaluate(el => { el.dataset.mountProbe = "same"; });

  fs.writeFileSync(path.join(data, "show-revenue"), "");
  const ready = grid.locator('[data-chart-slot="营收"] .panel-chart');
  await ready.waitFor();
  assert.equal(await grid.locator('[data-chart-slot="营收"]').getAttribute("data-mount-probe"), "same");
  assert.equal(await grid.locator('[data-chart-slot="净利润"] .panel-chart').count(), 0);
  await page.getByText("目前可核对的是营收。", {exact:true}).waitFor();

  fs.writeFileSync(path.join(data, "finish-answer"), "");
  await grid.locator('[data-chart-slot="净利润"]').getByText("未生成", {exact:true}).waitFor();
  assert.equal(await grid.locator('[data-chart-slot="营收"]').getAttribute("data-mount-probe"), "same");
  await page.getByText("核对完成：营收由五增至九，尚无净利润数据。", {exact:true}).waitFor();
  await page.setViewportSize({width:700,height:900});
  await page.waitForFunction(el => el.scrollWidth <= el.clientWidth + 1, await grid.elementHandle());
  const revenue = await ready.elementHandle();
  await ready.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  await ready.getByRole("table").getByText("2023Q4",{exact:true}).waitFor();
  await editor.fill("只看最近四季");
  await editor.press("Enter");
  await page.getByText("图表显示最近 4 季；正文保留原分析。",{exact:true}).waitFor();
  // Consecutive calendar quarters, not the last four rows. A missing Q1 stays missing.
  assert.deepEqual(await ready.getByRole("table").locator("tbody tr td:first-child").allTextContents(),
    ["2024Q2","2024Q3","2024Q4"]);
  assert(await revenue.evaluate(el => el.isConnected));
  const originalTint = await ready.getAttribute("data-chart-accent");
  assert(originalTint, "初始柱状图的解析色");
  await editor.fill("把营收换成橙色，其他别动");
  await editor.press("Enter");
  await page.getByText("已更新配色：营收。",{exact:true}).waitFor();
  await page.waitForFunction(({node,tint}) => node.getAttribute("data-chart-accent") !== tint,
    {node: revenue, tint: originalTint});
  assert.deepEqual(await ready.getByRole("table").locator("tbody tr td:first-child").allTextContents(),
    ["2024Q2","2024Q3","2024Q4"],"改色保留当前季度过滤和明细");
  await editor.fill("恢复全部季度");
  await editor.press("Enter");
  await ready.getByRole("table").getByText("2023Q4",{exact:true}).waitFor();
  assert(await revenue.evaluate(el => el.isConnected));
  console.log("PASS visual-workspace: text → three placeholders → independent charts, stable ranges and missing note");
  await page.setViewportSize({width:1400,height:900});
  await editor.fill("分析虚构试验两周的产量、耗水和损耗。只用样例，不联网。");
  await editor.press("Enter");
  await reading.getByText("样例产量增加。",{exact:true}).waitFor();
  assert.equal(await reading.locator(".panel-chart").count(), 0, "图先到，等待它的章节位置");
  fs.writeFileSync(path.join(data, "promote-answer"), "");
  const authored = reading.locator(".reply-section-figures");
  await authored.locator(".panel-chart").nth(2).waitFor();
  const order = await reading.locator("article[data-author=assistant]").last().evaluate(el =>
    [...el.querySelectorAll("h2,[data-chart-slot]")].map(node=>node.dataset.chartSlot ?? node.textContent.trim()));
  assert.deepEqual(order, ["试验结论","产量变化","产量","其他观测","耗水","损耗"]);
  assert.equal(await reading.getByText("yunyi-figures:",{exact:false}).count(),0);
  const fallback = reading.locator("article[data-author=assistant]").last();
  const autoLead = fallback.locator(".reply-section-figures[data-feature]");
  const autoPair = fallback.locator(".reply-section-figures").filter({has:page.locator('[data-chart-slot="耗水"]')});
  await autoLead.getByText("产量比第一周多。",{exact:true}).waitFor({timeout:6000});
  await fallback.getByText("耗水和损耗同步下降。",{exact:true}).waitFor({timeout:6000});
  assert.equal(await fallback.locator("[data-paired]").count(),0, "共同章节和横轴不能替模型声明对照");
  assert.equal(await fallback.getByText("产量比第一周多。",{exact:true}).count(),1);
  assert.equal(await fallback.locator(".reply-result[data-card-rail]").count(),1);
  const position = async () => {
    const [text,plot,water,loss] = await Promise.all([
      autoLead.locator(".reply-card-narration").boundingBox(),
      autoLead.locator(".reply-chart-slot").boundingBox(),
      autoPair.locator('[data-chart-slot="耗水"]').boundingBox(),
      autoPair.locator('[data-chart-slot="损耗"]').boundingBox(),
    ]);
    return {text,plot,water,loss};
  };
  const wideFallback = await position();
  assert(wideFallback.text.x < wideFallback.plot.x && wideFallback.water.y < wideFallback.loss.y);
  const originalChart = await autoLead.locator(".panel-chart").elementHandle();
  if (screenshots) {
    await page.setViewportSize({width:1440,height:1240});
    await fallback.evaluate(el=>{ const thread=el.closest(".thread"); if (thread) thread.scrollTop=0; });
    await shot("09-自动报告-宽窗.png");
  }
  await page.setViewportSize({width:650,height:885});
  const narrowFallback = await position();
  assert(narrowFallback.plot.y > narrowFallback.text.y && narrowFallback.loss.y > narrowFallback.water.y);
  assert(await originalChart.evaluate(el=>el.isConnected),"重排保持图表");
  if (screenshots) {
    await fallback.evaluate(el=>{ const thread=el.closest(".thread"); if (thread) thread.scrollTop=0; });
    await shot("10-自动报告-窄窗.png");
  }

  await page.setViewportSize({width:1440,height:960});
  assert.deepEqual(await frame(),shell,"多图回答保持输入框位置与材质");
  await page.setViewportSize({width:700,height:900});
  await page.waitForFunction(() => [...document.querySelectorAll(".reply-section-figures")]
    .every(el => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({width:1440,height:960});
  console.log("PASS semantic reading order: text first, verified figures wait for related sections");

  await editor.fill("只用这次读取到的记录，画两张内置图：样例总量和同比。\n"
    + "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json");
  await editor.press("Enter");
  const linked = reading.getByRole("region", {name:"同源数据联动"});
  const select = linked.getByRole("combobox", {name:"查看年份"});
  await select.waitFor({timeout:10000});
  const readout = linked.getByRole("table", {name:"所选年份的数据"});
  await select.selectOption("2021");
  assert.match(await readout.innerText(), /120 美元/);
  assert.match(await readout.innerText(), /20 %/);
  const line = linked.locator('.panel-chart[data-chart-kind="line"]');
  await line.getByRole("button", {name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox", {name:"查看数据", exact:true}).click();
  const point2021 = line.getByRole("button", {name:/选择 2021 ·/});
  const point2022 = line.getByRole("button", {name:/选择 2022 ·/});
  assert.equal(await point2021.getAttribute("aria-pressed"), "true");
  assert.equal(await point2022.getAttribute("aria-pressed"), "false");
  await point2022.focus();
  await point2022.press("Enter");
  assert.equal(await select.inputValue(), "2022");
  assert.equal(await point2022.getAttribute("aria-pressed"), "true");
  assert.match(await readout.innerText(), /10 %/);
  await select.selectOption("2020");
  assert.match(await readout.innerText(), /100 美元/);
  assert.match(await readout.innerText(), /无数据/);
  const first = await linked.locator(".panel-chart").first().elementHandle();
  const rangeControl = linked.getByRole("combobox", {name:"时间范围"});
  await rangeControl.selectOption("2");
  assert.equal(await select.inputValue(),"2022","屏蔽的年份自动回到实际可见的最新年份");
  assert.match(await readout.innerText(), /132 美元/);
  await page.getByRole("button", {name:"移除界面焦点"}).getByText("界面：同源数据 · 2022 年 ×").waitFor();
  await linked.evaluate(el=>el.scrollIntoView({block:"start"}));
  await shot("06-同源年份与范围.png");
  await rangeControl.selectOption("0");
  assert.equal(await select.inputValue(),"2022","恢复范围时仍保留视口内的年份");
  await select.selectOption("2020");
  await editor.fill("只看最近两年");
  await editor.press("Enter");
  await linked.getByText("最近 2 年 · 2021–2022").waitFor();
  assert.deepEqual(await select.locator("option").allTextContents(), ["2021","2022"]);
  assert(await first.evaluate(el => el.isConnected), "裁剪范围保持原图表实例");
  await editor.fill("查看全部年份");
  await editor.press("Enter");
  assert.deepEqual(await select.locator("option").allTextContents(), ["2020","2021","2022"]);
  console.log("PASS verified-linked-period: 排除无基期的同比，保留图表，局部切换时间范围");
  await editor.fill("看一页季度经营分析：对照营收、净利润和现金流的变化。");
  await editor.press("Enter");
  await reading.getByRole("heading",{name:"Q4 营收环比增长 21%"}).waitFor();
  await authored.locator(".panel-chart").nth(2).waitFor();
  const reportRoot = reading.locator(composition);
  assert.equal(await reportRoot.count(),1,"解释型多图报告使用同一个回答编排根");
  assert.equal(await reportRoot.locator(".panel-chart").count(),3);
  await reading.evaluate(el => {el.scrollTop=0;});
  assert.deepEqual(await frame(),shell);
  const shared = reading.getByRole("group",{name:"本节图表"});
  assert.equal(await shared.locator(".panel-chart").count(),2);
  assert.equal(await authored.first().locator(".panel-chart").count(),1);
  const visuals = authored.locator(".panel-chart");
  const tints = await visuals.evaluateAll(nodes => nodes.map(el => el.getAttribute("data-chart-accent")));
  assert(tints.every(Boolean) && new Set(tints).size === 3, "同一财报的蓝、青绿、紫分别实际绘制");
  const profit = visuals.nth(1);
  const originalPlot = await profit.elementHandle();
  const inPlace = await reading.locator("article[data-author=assistant]").last().getAttribute("id");
  await editor.fill("只把净利润改成橙色");
  await editor.press("Enter");
  await page.getByText("已更新配色：净利润。",{exact:true}).waitFor();
  await page.waitForFunction(({node,tint}) => node.getAttribute("data-chart-accent") !== tint,
    {node:originalPlot,tint:tints[1]});
  assert.equal(await visuals.nth(0).getAttribute("data-chart-accent"),tints[0]);
  assert.equal(await visuals.nth(2).getAttribute("data-chart-accent"),tints[2]);
  assert.equal(await reading.locator("article[data-author=assistant]").last().getAttribute("id"),inPlace);
  const updatedTint = await profit.getAttribute("data-chart-accent");
  const lineDot = profit.locator(".openui-line-chart-dot").first();
  if (await lineDot.count()) assert(await lineDot.evaluate((el) => {
    const host=el.closest(".common-chart");
    const sample=document.createElement("span");
    sample.style.color=host.style.getPropertyValue("--common-series-primary");
    host.append(sample);
    const matches=getComputedStyle(sample).color===getComputedStyle(el).stroke;
    sample.remove();
    return matches;
  }),"折线的空心点与所选系列颜色一致");
  await expandFigure(profit);
  const preview = page.locator("aside.resource-panel");
  await preview.locator(".panel-chart").waitFor();
  assert.equal(await preview.locator(".panel-chart").getAttribute("data-chart-accent"),updatedTint);
  await preview.getByRole("button",{name:"收起",exact:true}).click();
  await profit.waitFor();
  assert.equal(await profit.getAttribute("data-chart-accent"),updatedTint);
  await page.reload();
  await reading.getByRole("heading",{name:"Q4 营收环比增长 21%"}).waitFor();
  await profit.waitFor();
  assert.equal(await profit.getAttribute("data-chart-accent"),updatedTint,"刷新后回读已保存的颜色");
  console.log("PASS chart appearance: actual three tints, one in-place edit, range, preview and persistence");
  const positions = await authored.locator(".reply-chart-slot").evaluateAll(nodes =>
    nodes.map(el => {const {x,y,width}=el.getBoundingClientRect(); return {x,y,width};}));
  const prose = await reading.locator("article[data-author=assistant] .body").first().boundingBox();
  const leadFrame = await authored.first().boundingBox();
  const peerFrame = await shared.boundingBox();
  assert(Math.abs(leadFrame.x - peerFrame.x) <= 1 && Math.abs(leadFrame.width-peerFrame.width) <= 1,
    "主卡、对照卡共享左右边界");
  assert(Math.abs(leadFrame.x - prose.x) <= 1 && prose.width < leadFrame.width,
    "正文与卡片左边线对齐，正文仍保持阅读宽度");
  assert(positions[0].width < leadFrame.width * .7 && positions[0].x > leadFrame.x + 200,
    "只有四个点的图在主卡右侧，没有被整卡拉伸");
  await authored.first().getByText("150 亿元",{exact:true}).waitFor();
  const amount = authored.first().locator(".content-measure");
  assert.equal(await amount.textContent(),"150 亿元","数字和单位分层时保持复制文本逐字不变");
  assert(await amount.evaluate(el=>{
    const unit=el.querySelector(".content-measure-unit");
    return parseFloat(getComputedStyle(unit).fontSize) < parseFloat(getComputedStyle(el).fontSize)
      && getComputedStyle(el).fontVariantNumeric.includes("tabular-nums");
  }),"图文卡用等宽数字，单位较轻");
  const chartNote = authored.first().locator(".reply-card-note");
  const noteSize = await chartNote.evaluate(el=>{
    const css=getComputedStyle(el);return [css.fontSize,css.lineHeight,css.color];
  });
  await shared.getByText(/各图保留独立刻度/).waitFor();
  const profitInsight = shared.locator('[data-chart-slot="净利润"] .reply-figure-insight');
  const cashInsight = shared.locator('[data-chart-slot="经营现金流"] .reply-figure-insight');
  await profitInsight.getByText("利润连续四季走高。",{exact:true}).waitFor();
  await cashInsight.getByText("经营现金流增至 60 亿元。",{exact:true}).waitFor();
  assert.equal(await shared.getByText(/详细解读：继续核对/).count(),0);
  const analysis = reading.getByText(/详细解读：继续核对/);
  await analysis.waitFor();
  const sharedBox=await shared.boundingBox(), analysisBox=await analysis.boundingBox();
  assert(analysisBox.y >= sharedBox.y + sharedBox.height - 2,"完整正文在图组之后");
  assert.equal(await shared.getByRole("list",{name:"共用图例"}).count(),0,"不同指标默认不合并图例");

  const plate = locator => locator.evaluate(el => {
    const css = getComputedStyle(el);
    return {color:css.backgroundColor, light:css.backgroundImage, depth:css.boxShadow,
      rim:css.borderTopStyle, radius:css.borderTopLeftRadius, blur:css.backdropFilter};
  });
  const leadPlate = authored.first();
  const lightLead = await plate(leadPlate);
  const lightPeer = await plate(shared);
  assert.equal(lightLead.light, lightPeer.light,"主卡和对照卡继承同一光源");
  assert.notEqual(lightLead.color, lightPeer.color,"重点卡有更清晰的底板");
  for (const card of [lightLead,lightPeer]) {
    assert.equal(card.radius,"22px");
    assert.equal(card.rim,"solid");
    assert.equal(card.blur,"none","滚动卡片不使用实时模糊");
  }
  const inner = await plate(shared.locator(".panel[data-card-subject]").first());
  assert.equal(inner.color,"rgba(0, 0, 0, 0)","对照卡内部不再套一层底板");
  assert.equal(inner.depth,"none");
  await page.emulateMedia({colorScheme:"dark"});
  assert.notEqual((await plate(leadPlate)).color,lightLead.color);
  if (screenshots) {
    await page.setViewportSize({width:1440,height:1150});
    await leadPlate.evaluate(el => {
      for (let node=el.parentElement; node; node=node.parentElement) node.scrollTop=0;
    });
    await shot("06-财务三图-深色.png");
    await page.setViewportSize({width:1440,height:960});
  }
  await page.emulateMedia({colorScheme:"light", forcedColors:"active"});
  assert.equal((await plate(shared)).light,"none");
  assert.equal((await plate(shared)).depth,"none");
  assert.equal((await plate(shared)).rim,"solid","高对比模式保留实体边界");
  await page.emulateMedia({forcedColors:"none"});

  assert(positions[1].y === positions[2].y && positions[1].x < positions[2].x, "只让明确对照的两图并排");
  if (screenshots) {
    const viewport = page.viewportSize();
    await page.setViewportSize({width:1440,height:1120});
    await editor.blur();
    await reading.getByRole("heading",{name:"Q4 营收环比增长 21%"}).evaluate(el => {
      const scroller = el.closest(".thread")?.parentElement;
      if (scroller) scroller.scrollTop = 0;
      el.scrollIntoView({block:"nearest",behavior:"instant"});
    });
    await shot("03-财务三图.png");
    await page.setViewportSize(viewport);
  }
  for (const chart of await shared.locator(".panel-chart").all()) {
    await chart.getByRole("button",{name:"图表选项"}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    await chart.getByRole("table").waitFor();
  }
  await page.setViewportSize({width:480,height:1150});
  await page.waitForFunction(() => {
    const zone = document.querySelector(".reply-section-figures[data-paired]");
    return !!zone && zone.scrollWidth <= zone.clientWidth + 1;
  });
  assert.equal((await plate(shared)).radius,"20px");
  assert.equal(await shared.getByRole("table").count(),2,"调整窗口不损失已展开明细");
  const compact = await authored.locator(".reply-chart-slot").evaluateAll(nodes => nodes.map(el=>el.getBoundingClientRect().y));
  assert(compact[0] < compact[1] && compact[1] < compact[2], "窄窗三图保持原顺序");
  assert.equal(await shared.locator(".panel-chart").count(),2,"窄窗不拆散对照卡");
  const leadNote = await authored.first().getByText("150 亿元",{exact:true}).boundingBox();
  assert(leadNote.y < compact[0], "窄窗按结论、主图、对照图的顺序");
  for (const chart of await shared.locator(".panel-chart").all()) {
    await chart.getByRole("button",{name:"图表选项"}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  }
  if (screenshots) {
    await reading.getByRole("heading",{name:"Q4 营收环比增长 21%"}).evaluate(el => {
      document.activeElement?.blur();
      el.closest(".thread").scrollTop = 0;
    });
    await page.mouse.move(0,0);
    await shot("05-财务三图-窄窗.png");
  }
  await page.setViewportSize({width:1440,height:960});
  const report = reading.locator("article[data-author=assistant]").last();
  const getSectionOrder = () => report.locator("[data-chart-slot]").evaluateAll(nodes =>
    nodes.map(el=>el.dataset.chartSlot));
  const cash = report.locator('[data-chart-slot="经营现金流"] .panel-chart');
  const cashPlot = await cash.elementHandle();
  await cash.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const oldReadingWidth = (await report.locator(".body").first().boundingBox()).width;
  await editor.fill("把营收图放宽一点");
  await editor.press("Enter");
  await page.getByText("已调整「营收」的显示宽度。",{exact:true}).waitFor();
  await page.waitForFunction(min => (document.querySelector('[data-chart-slot="营收"]')?.getBoundingClientRect().width ?? 0) > min,
    positions[0].width + 40);
  assert(Math.abs((await report.locator(".body").first().boundingBox()).width - oldReadingWidth) <= 1,
    "只扩宽指定的图，正文不动");
  await editor.fill("把经营现金流图移到营收图下面");
  await editor.press("Enter");
  await page.getByText("已将「经营现金流」移到「营收」之后。",{exact:true}).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-result=answer] [data-chart-slot]')]
    .map(el=>el.dataset.chartSlot).join(",") === "营收,经营现金流,净利润");
  assert.deepEqual(await getSectionOrder(), ["营收","经营现金流","净利润"]);
  assert(await cashPlot.evaluate(el=>el.isConnected), "跨章节移动保留同一图表实例");
  assert.equal(await cash.getByRole("table").count(), 1, "移动后仍保留原来展开的数据");
  assert.equal(await report.getAttribute("id"), inPlace, "只更新现有回答");
  await page.reload();
  await report.getByRole("heading",{name:"Q4 营收环比增长 21%"}).waitFor();
  assert.deepEqual(await getSectionOrder(), ["营收","经营现金流","净利润"],"重开后保留布局");
  await editor.fill("恢复图表布局");
  await editor.press("Enter");
  await page.getByText("已恢复原来的图表排版。",{exact:true}).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-result=answer] [data-chart-slot]')]
    .map(el=>el.dataset.chartSlot).join(",") === "营收,净利润,经营现金流");
  console.log("PASS local figure layout: width, stable cross-section move, persistence, restore");
  await editor.fill("给我两种文件备份方案，用两张纯文字卡片并列，不联网。");
  await editor.press("Enter");
  await reading.getByRole("heading",{name:"本地备份"}).waitFor();
  await reading.getByRole("heading",{name:"异地备份"}).waitFor();
  await reading.getByText("按恢复速度与故障范围选择。").waitFor();
  assert.equal(await reading.locator(".panel-row > .panel-group").count(),2);
  await reading.locator('article[data-author="assistant"][data-status="完成"]').getByText("按恢复速度与故障范围选择。").waitFor();
  const textCards = reading.locator(".panel-row > .panel-group");
  await textCards.first().getByText("恢复快",{exact:true}).waitFor();
  const textPlate = await plate(textCards.first());
  assert.equal(textPlate.color,lightPeer.color,"纯文字卡和对照卡共用相同底板");
  assert.equal(textPlate.light,lightPeer.light);
  assert.equal(textPlate.blur,"none");
  assert.equal(await textCards.first().locator('[data-text-role="headline"]').count(), 1);
  assert.equal(await textCards.first().locator('[data-tone="warning"] svg').count(),1);
  const cardBody = textCards.first().locator('[data-text-role="body"]').first();
  assert.deepEqual(await cardBody.evaluate(el=>{
    const css=getComputedStyle(el);return [css.fontSize,css.lineHeight,css.color];
  }),noteSize,"独立文字卡的正文与图文卡解读共用语义字阶与墨色");
  assert(await textCards.first().locator('[data-text-role="headline"]').evaluate(el=>
    parseFloat(getComputedStyle(el).fontSize) > parseFloat(getComputedStyle(el.parentElement.querySelector('[data-text-role="body"]')).fontSize)));

  const light = await textCards.first().locator('[data-tone="warning"]').evaluate(el => getComputedStyle(el).color);
  await page.emulateMedia({colorScheme:"dark"});
  const dark = await textCards.first().locator('[data-tone="warning"]').evaluate(el => getComputedStyle(el).color);
  assert.notEqual(light,dark,"状态文字随系统明暗主题映射");
  if (screenshots) await shot("07-纯文字方案卡-深色.png");
  await page.emulateMedia({colorScheme:"light"});
  await shot("04-纯文字方案卡.png");
  console.log("PASS semantic cards: open prose, independent lead, shared chart comparison, and text option cards");

  const releaseBatch = stage => fs.writeFileSync(path.join(data, "batch-"+stage), "");
  await editor.fill("不联网。用虚构材料做设备分析，分别画三张柱状图。Q1 / Q2：装配量 12 / 18 件，缺陷数 7 / 5 件，抽检量 18 / 25 件。按装配趋势与质量观测分组，保留说明。");
  await editor.press("Enter");
  const batching = reading.locator("article[data-author=assistant]").filter({hasText:"离线设备验收：装配量增加。"});
  const slots = batching.locator("[data-chart-slot]");
  const slotOrder = () => batching.locator("h2,[data-chart-slot]").evaluateAll(nodes =>
    nodes.map(el => el.dataset.chartSlot ?? el.textContent.trim()));
  const expectedOrder = ["装配趋势","装配量","质量观测","缺陷数","抽检量"];
  await batching.getByText("离线设备验收：装配量增加。",{exact:true}).waitFor({timeout:7500});
  assert.equal(await batching.locator(".panel-chart").count(),0, "首张图的 JSON 对象未闭合时只展示结论");

  releaseBatch("finish-first-object");
  const firstChart = batching.locator('[data-chart-slot="装配量"] .panel-chart');
  await firstChart.waitFor({timeout:7500});
  assert.equal(await batching.locator(".panel-chart").count(),1,"后两张图的字节仍未发出，首张已可使用");
  assert.deepEqual(await slotOrder(), expectedOrder);
  const rememberedSlots = await slots.elementHandles();
  const rememberedChart = await firstChart.elementHandle();
  await firstChart.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  await firstChart.getByRole("table").getByText(/18/).waitFor();
  await shot("08-三图流式-只有首图.png");

  releaseBatch("send-later-objects");
  await batching.locator(".panel-chart").nth(2).waitFor({timeout:7500});
  assert.deepEqual(await slotOrder(), expectedOrder);
  assert.equal(await batching.getAttribute("data-status"), "生成中", "最后一帧仍未发时已可查看后两图");
  await firstChart.getByRole("table").getByText(/18/).waitFor();
  releaseBatch("finish-tool");
  await reading.locator('article[data-author="assistant"][data-status="完成"]')
    .getByText("离线设备验收：装配量增加。",{exact:true}).waitFor({timeout:7500});
  assert.deepEqual(await slotOrder(), expectedOrder);
  assert(await rememberedChart.evaluate(el => el.isConnected), "后续图与最终保存均不重建首张图");
  for (const slot of rememberedSlots) assert(await slot.evaluate(el => el.isConnected),"预留位置在整轮流式中保持原节点");
  await firstChart.getByRole("table").getByText(/18/).waitFor();
  console.log("PASS streamed chart group: no partial chart, first usable before later bytes and stable final chart/table");


  await editor.fill("版式回归：读一下样例甲和样例乙的盈利与投入。这是一个新问题，与上一份设备分析无关。");
  await editor.press("Enter");
  const matched = reading.locator("article[data-author=assistant]").last();
  const companyGroup = matched.locator(".reply-section-figures[data-paired]");
  const mergedLegend = companyGroup.getByRole("list",{name:"共用图例"});
  await mergedLegend.waitFor();
  assert.deepEqual(await mergedLegend.locator("li").allTextContents(),["样例甲 2026Q3","样例乙 2025Q3"]);
  assert.equal(await companyGroup.getByText("财季不同，仅作量级参照").count(),1);
  const sampleProfit = companyGroup.locator('[data-chart-slot="盈利表现"]');
  const sampleCash = companyGroup.locator('[data-chart-slot="投入与现金流"]');
  const objectFilter = companyGroup.getByRole("combobox",{name:"对照对象"});
  for (const slot of [sampleProfit, sampleCash]) {
    await slot.getByRole("button",{name:"图表选项"}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  }
  const originalObjects = await companyGroup.getByRole("figure").elementHandles();
  await objectFilter.selectOption("样例乙 2025Q3");
  for (const slot of [sampleProfit,sampleCash]) {
    const details = slot.getByRole("table");
    assert.equal(await details.getByRole("columnheader",{name:/样例甲/}).count(),0);
    assert.equal(await details.getByRole("columnheader",{name:/样例乙/}).count(),1);
  }
  await objectFilter.selectOption("");
  assert.equal(await companyGroup.getByRole("columnheader",{name:/样例甲/}).count(),2);
  assert((await Promise.all(originalObjects.map(node=>node.evaluate(el=>el.isConnected)))).every(Boolean));
  await sampleProfit.getByText("样例甲归母净利高于营业利润，样例乙相反。",{exact:true}).waitFor();
  await sampleCash.getByText("样例乙自由现金流为 33 亿元；样例甲留空。",{exact:true}).waitFor();
  const details = matched.getByText(/盈利指标的差异需要结合/);
  await details.waitFor();
  assert((await details.boundingBox()).y >= (await companyGroup.boundingBox()).y+(await companyGroup.boundingBox()).height-2);
  const profitNode = await sampleProfit.elementHandle();
  const cashNode = await sampleCash.elementHandle();
  const waitForChartPlacement = (stacked) => page.waitForFunction(({ first, second, stacked }) => {
    const a = first.getBoundingClientRect();
    const b = second.getBoundingClientRect();
    if (!(a.width && a.height && b.width && b.height)) return false;
    return stacked
      ? Math.abs(a.x-b.x)<2 && a.bottom<=b.y+1
      : a.x<b.x && Math.abs(a.y-b.y)<2;
  }, { first:profitNode, second:cashNode, stacked });
  await waitForChartPlacement(false);
  if (screenshots) {
    await page.setViewportSize({width:1440,height:1040});
    await matched.evaluate(el=>{el.closest(".thread").scrollTop=0;});
    await shot("11-双图共享图例-宽窗.png");
  }
  await page.setViewportSize({width:650,height:1220});
  await waitForChartPlacement(true);
  if (screenshots) {
    await matched.evaluate(el=>{el.closest(".thread").scrollTop=0;});
    await shot("12-双图共享图例-窄窗.png");
  }
  await page.setViewportSize({width:1440,height:960});
  console.log("PASS 双图独立解读、共用图例、图后完整正文及宽窄布局");

  for (const count of [3,4]) {
    await editor.fill(`季度排版验收${count===4?"四":"三"}图，分析虚构公司的经营情况，使用样例数据。`);
    await editor.press("Enter");
    const answer = reading.locator('article[data-status="完成"]').filter({
      has:page.locator(`.reply-chart-slot:nth-of-type(${count})`),
      hasText:"示例公司营收与利润逐季增长",
    }).last();
    const cards = answer.locator(".reply-chart-slot");
    await cards.nth(count-1).locator(".panel-chart").waitFor();
    assert.equal(await cards.count(),count);
    const chart = cards.first().locator(".panel-chart");
    const instance = await chart.elementHandle();
    async function checkGrid(width, columns) {
      await page.setViewportSize({width,height:1040});
      const boxes = await cards.evaluateAll(nodes=>nodes.map(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();
        return {x,y,width,height};
      }));
      for (const [i,box] of boxes.entries()) {
        assert(box.x >= 0 && box.x+box.width <= width+1 && box.width >= 320,JSON.stringify(boxes));
        assert(Math.abs(box.x-boxes[i%columns].x)<1 && Math.abs(box.y-boxes[i-i%columns].y)<1,JSON.stringify(boxes));
        if (i%columns) assert(box.x >= boxes[i-1].x+boxes[i-1].width,JSON.stringify(boxes));
        if (i>=columns) assert(box.y >= boxes[i-columns].y+boxes[i-columns].height,JSON.stringify(boxes));
      }
      assert(await instance.evaluate(el=>el.isConnected),"缩放保留原图");
      assert(await answer.evaluate(el=>{const t=el.closest(".thread");return t.scrollWidth<=t.clientWidth+1;}));
    }
    await checkGrid(1707,count===4?2:3);
    assert.equal((await composer.boundingBox()).width,736);
    assert((await answer.locator(".body").first().boundingBox()).width<=736);
    assert.equal((await answer.locator(".reply-section-figures").boundingBox()).width,1440);
    if (count===3) {
      const table = await answer.locator(".body table").boundingBox();
      assert(table.width>1500 && Math.abs(table.x*2+table.width-1707)<2,JSON.stringify(table));
    }
    if (count===4) {
      await answer.evaluate(el=>{el.closest(".thread").scrollTop=0;});
      await shot("13-季度四图.png");
    }
    await chart.getByRole("button",{name:"图表选项"}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    const value = chart.getByRole("table").getByText("221",{exact:true});
    await value.waitFor();
    await checkGrid(960,2);
    await checkGrid(390,1);
    await checkGrid(1440,count===4?2:3);
    assert(await value.isVisible(),"跨断点保留已打开的原始数据");
    console.log("PASS 自适应季度图组",count,"张，1707 → 960 → 390 → 1440");
  }

  await editor.fill("排版验收：趋势与原表。按虚构资料把图与来源表一起展示。");
  await editor.press("Enter");
  const support = reading.locator('[data-figure-layout="support"]');
  const dataSlot = support.locator('[data-chart-slot="季度原表"]');
  await dataSlot.getByRole("table").getByText("170",{exact:true}).waitFor();
  const trendSlot = support.locator('[data-chart-slot="核心营收"]');
  const [trendSpace, dataSpace] = await Promise.all([trendSlot.boundingBox(),dataSlot.boundingBox()]);
  assert(trendSpace.width > dataSpace.width && Math.abs(trendSpace.y-dataSpace.y)<2);
  await page.setViewportSize({width:700,height:980});
  const [stackTrend, stackData] = await Promise.all([trendSlot.boundingBox(), dataSlot.boundingBox()]);
  assert(Math.abs(stackTrend.x-stackData.x)<2 && stackData.y>=stackTrend.y+stackTrend.height-1);
  await page.setViewportSize({width:1440,height:960});
  console.log("PASS 异构主辅块：图与原表宽窗对齐、窄窗原序");

  await editor.fill("排版验收：主模块和双辅模块。使用虚构指标演示一个主模块和两个辅助模块。");
  await editor.press("Enter");
  const overview = reading.locator('article[data-status="完成"] [data-figure-layout="overview"]');
  await overview.getByText("第三季度营收为 170 亿元。",{exact:true}).waitFor();
  const overviewSlots = overview.locator("[data-chart-slot]");
  await overviewSlots.nth(2).locator(".panel-chart").waitFor();
  const main = overviewSlots.nth(0);
  const [lead,left,right] = await Promise.all([main.boundingBox(),overviewSlots.nth(1).boundingBox(),overviewSlots.nth(2).boundingBox()]);
  assert(Math.abs(lead.x-left.x)<2 && Math.abs(left.y-right.y)<2 && lead.y<left.y);
  assert(Math.abs(lead.x+lead.width-right.x-right.width)<2);
  const plot = main.locator(".panel-chart");
  await plot.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const existing = await plot.elementHandle();
  await page.setViewportSize({width:690,height:950});
  const [a,b] = await Promise.all([overviewSlots.nth(1).boundingBox(), overviewSlots.nth(2).boundingBox()]);
  assert(Math.abs(a.x-b.x)<2 && a.y+a.height<=b.y+1);
  await page.setViewportSize({width:1440,height:960});
  if (screenshots) {
    await overview.evaluate(el=>{ el.closest(".thread").scrollTop=0; });
    await shot("13-核心与辅助模块-宽窗.png");
  }
  await editor.fill("把核心营收放大，再打开 https://example.com/report");
  await editor.press("Enter");
  await reading.locator('[data-chart-slot="核心营收"][data-figure-width="wide"]').waitFor({timeout:7000});
  await page.waitForFunction(() => window.__nativePreviewOps.some(event =>
    event.action === "open" && event.url === "https://example.com/report"), null, {timeout:7000});
  const preserved = await existing.evaluate(el => el.isConnected && el.querySelector("table")?.textContent?.includes("170"));
  assert(preserved,"打开资料并放大主图时，图表实例及其展开数据保留");
  console.log("PASS 语义主次、宽窄对齐、放大加资料与图表状态保留");
  const sourcePreview = page.locator("aside.resource-panel[data-web]:visible").getByRole("button",{name:"收起",exact:true});
  if (await sourcePreview.count()) await sourcePreview.click();
  await editor.fill("同时读取以下两个公开网址。\n补读验收来源： https://good.example/report\n资料乙： https://late.example/report");
  await editor.press("Enter");
  const result = reading.locator('article[data-status="完成"][data-author="assistant"]').filter({hasText:"初始核对"}).last();
  await result.getByText("初始核对：样本数值为 70。",{exact:false}).waitFor();
  const before = await result.locator(".body").first().textContent();
  const reportId = await result.getAttribute("id");
  await result.getByRole("button",{name:"核实 1 个来源，另 1 个网页未读到"}).click();
  const retries = result.getByRole("list",{name:"可单独重读的来源"});
  assert.equal(await retries.getByRole("button",{name:"重读此来源"}).count(),1);
  assert.equal(await retries.getByRole("link").count(),0);
  await retries.getByRole("button",{name:"重读此来源"}).press("Enter");
  await retries.getByText("补读公开样本：记录为 108。",{exact:true}).waitFor();
  assert.equal(await result.getAttribute("id"),reportId);
  assert.equal(await result.locator(".body").first().textContent(),before);
  await shot("14-原位补读.png");
  console.log("PASS 单独补读暂时超时的已指定来源，原回答不重写");

  await editor.fill("作品卡过宽验收：创建一个名为复利效应的网页演示。");
  await editor.press("Enter");
  const web = reading.locator(".web-fit-fallback .web-artifact-card");
  const open = web.getByRole("button",{name:"打开预览：复利效应",exact:true});
  await open.waitFor();
  await web.getByText("调节年化收益率，观察长期复利效果。",{exact:true}).waitFor();
  assert.equal(await web.getByRole("button",{name:"查看说明"}).count(),0,"一句作品说明直接显示");
  assert.equal(await reading.locator(".visual-reply iframe").count(),0,"降级后不遗留 iframe");
  const dismiss = page.getByRole("button",{name:"关闭发现提示",exact:true});
  if (await dismiss.isVisible()) await dismiss.click();
  await shot("15-复利效应-作品卡.png");
  await open.press("Enter");
  const panel = page.locator('aside.resource-panel[aria-label="复利效应.html 资源面板"]');
  const iframe = panel.locator("iframe");
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute("sandbox"),"allow-scripts");
  await panel.frameLocator("iframe").getByRole("slider").waitFor();
  await panel.getByRole("button",{name:"收起",exact:true}).click();
  await open.waitFor();
  console.log("PASS 过宽网页降级成作品卡，说明保留，键盘打开应用内预览并返回");
  await chartReadoutReturn(page,editor,reading,shot);


}

module.exports = {visualWorkspace};
