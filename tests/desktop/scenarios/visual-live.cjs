const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

async function graphicChanges(plot, before) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (!before.equals(await plot.screenshot())) return true;
    await delay(150);
  }
  return false;
}

const cases = [
  ["web-card", "用 create_web_artifact 保存一个名为「复利效应.html」的独立网页作品。HTML 只需要标题“复利效应”和一段说明，保持在 300 字以内，直接生成，不用搜索。只在单独一行返回原始资源链接，不要在对话里内嵌。"],
  ["short-chat", "请用一句完整的话回答：你好，欢迎来到云仪。不要调用工具。"],
  ["mixed-panel", "用一段中文、一张折线图和一个能联动读数的滑杆，讲解定速运动。先说明距离等于速度乘以时间；用一张云仪内置的声明式面板（不要调用网页工具）展示时间、速度和距离。要求可以拖动速度，并改变面板的距离指标读数和图上的轨迹。最后在面板脚注加一条口径说明，使用秒和米。"],
  ["openui-flow-request", "给我画一个流程图吧。"],
  ["openui-flow-branch", "画一个流程图：收到退款申请后检查是否超过 7 天。未超过就原路退款，超过则转人工复核。判断节点的出边标记是和否，图后简短说明两条分支。"],
  ["native-flow", "给第一次用云仪的人讲清楚这套文件保存规则：用户指定目录时优先用它；没指定时如果当前任务有项目目录就保存到项目内；没有项目目录就放到默认输出目录。最后解释这不会改变下一个任务的默认目录。"],
  ["native-trend", "请帮我看这组每月账户结余，2025 年 1 月 20 元、2 月 35 元、3 月 27 元、4 月 51 元、5 月 49 元。先说总体变化，解释两次回落，并在最后标明统计口径是月末余额。"],
  ["openui-trend", "请分析月末余额：一月 20 元、二月 35 元、三月 27 元、四月 51 元、五月 49 元。先给结论，然后画一张折线图，图后说明最后一次回落；不要输出网页或 JSON 面板。"],
  ["native-bar", "请画一张内置柱状图看本月预算变化，单位万元：第一周增加 4，第二周减少 2，第三周确实是 0，第四周未填报。保留四周的原始顺序，优先强调第二周，使用橙色系，让我可以点选核对数值。用一句话说明第四周不是零。不要生成网页。"],
  ["native-funnel", "用一张漏斗图说明这个月的实际转化：1000 人访问，260 人注册，80 人试用，50 人付费。先说哪个阶段流失最多，图后补一句总转化率。"],
  ["pythagoras", "给我用形象的表达讲解一下，证明一下勾股定理。"],
  ["lever", "不用长段文字，直接在对话里用一幅可操作的图解释杠杆为什么能省力：把支点、两边力臂和负载画出来，滑动一个参数能看到力臂和所需的力怎样一起变化。"],
];

async function openChartData(chart) {
  await chart.locator("[aria-label=图表选项]").click();
  await chart.page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
}

async function reportRenderedFonts(page, reply) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const {root} = await cdp.send("DOM.getDocument");
    const id = await reply.getAttribute("id");
    const {nodeId} = await cdp.send("DOM.querySelector", {nodeId: root.nodeId, selector: `#${id} .markdown p`});
    if (nodeId) {
      const {fonts} = await cdp.send("CSS.getPlatformFontsForNode", {nodeId});
      console.log("正文实际字体:", fonts.map((font) => font.familyName).join(" / "));
    }
  } finally {
    await cdp.detach();
  }
}

async function checkReadingLane(reply, page, chart = reply.locator(".panel-chart").first()) {
  await page.waitForFunction(() => {
    const article = [...document.querySelectorAll('article[data-author=assistant][id^="msg-"]')].at(-1);
    return !!article?.querySelector(".panel-chart");
  });
  const chartElement = await chart.elementHandle();
  const lane = await reply.evaluate((article, figure) => {
    const result = article.querySelector(":scope > [data-answer-composition]");
    const bodies = [...result.querySelectorAll(":scope > .body")];
    const frame = figure.closest(".reply-section-figures");
    const caption = figure.querySelector(".trend-result") || figure.querySelector("figcaption h3, figcaption") || figure.closest(".panel")?.querySelector(".panel-head h3");
    const composer = document.querySelector(".composer");
    const box = (element) => {
      const {left, right, width} = element.getBoundingClientRect();
      return {left, right, width};
    };
    return {result: box(result), bodies: bodies.map(box), frame: box(frame), figure: box(figure),
      sizing:frame.dataset.adaptive, report:result.hasAttribute("data-card-rail"),
      title: caption ? box(caption) : null, composer: box(composer),
      viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth};
  }, chartElement);
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  const contained = (outer, inner) => outer.left <= inner.left + 1.5 && outer.right >= inner.right - 1.5;
  const center = box => (box.left+box.right)/2;
  const limit = lane.sizing==="single" ? 880 : lane.sizing==="wide" ? lane.viewport*.94 : 1440;
  assert(near(center(lane.frame),center(lane.composer)) && near(center(lane.result),center(lane.composer))
    && lane.composer.width<=736 && (lane.report || near(lane.result.width,lane.composer.width))
    && lane.bodies.every(body => near(body.left,lane.result.left) && body.width<=736 && contained(lane.result,body)),
    "正文保持阅读宽度，图卡与输入区居中："+JSON.stringify(lane));
  assert(lane.sizing ? contained(lane.frame,lane.result) && lane.frame.width<=Math.max(lane.result.width,limit)+1
    : near(lane.frame.width,lane.result.width),"图卡宽度应符合内容类型："+JSON.stringify(lane));
  assert(contained(lane.frame, lane.figure) && (!lane.title || contained(lane.frame, lane.title)),
    "图表及其标题必须留在图卡边界内");
  assert(lane.result.width <= 1440 && lane.frame.left>=0 && lane.frame.right<=lane.viewport+1
    && lane.page <= lane.viewport, "内容列过宽或造成整页横向滚动");
}

async function visualLive(page, { evidence, timeout, report, workspaceRoot, verifyWorkspaceRead, verifyWebRead, verifyOnlineWorkspace }) {
  if (process.env.YUNYI_VISUAL_CASE === "layout-balance-live") return require("./layout-balance.cjs").live(page,timeout);
  if (process.env.YUNYI_VISUAL_CASE === "terminal-layout-live") return require("./timeline-audit.cjs").live(page,timeout);
  if (process.env.YUNYI_VISUAL_CASE === "unified-content-live") return require("./unified-content.cjs").live(page,timeout);
  if (process.env.YUNYI_VISUAL_CASE === "native-controls-live") return require("./native-controls.cjs").live(page,timeout);
  if (process.env.YUNYI_VISUAL_CASE === "html-escape-live") return require("./html-escape.cjs").live(page,timeout);
  if (process.env.YUNYI_VISUAL_CASE === "media-nodes-live") return require("./media-nodes.cjs").live(page, workspaceRoot, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "default-answer-page-live" && process.env.YUNYI_TEXT_AXES === "1") {
    return require("./text-axes.cjs").live(page,timeout);
  }
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const webBatch = /^web-batch-(sources|search|pipeline-fixture)-live$/.exec(process.env.YUNYI_VISUAL_CASE);
  if (process.env.YUNYI_VISUAL_CASE === "automatic-visual-live") {
    await require("./automatic-visual-live.cjs").automaticVisualLive(page, timeout);
    report();
    return;
  }
  if (webBatch) return require("./web-batch-live.cjs").webBatchLive(page, webBatch[1], timeout);
  if (process.env.YUNYI_VISUAL_CASE === "unified-answer-live") return require("./unified-answer-live.cjs").unifiedAnswerLive(page, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "default-answer-page-live") {
    if (process.env.YUNYI_VISUAL_SEMANTICS === "1") return require("./visual-semantics.cjs").live(page,timeout);
    try { return await require("./default-answer-page-live.cjs").desktopCompositionLive(page, timeout); }
    finally { report(); }
  }
  if (process.env.YUNYI_VISUAL_CASE === "desktop-composition-live") return require("./desktop-composition-live.cjs").desktopCompositionLive(page, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "report-balance-live") return require("./report-balance-live.cjs").desktopCompositionLive(page, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "spatial-canvas-live") return require("./spatial-canvas-live.cjs").spatialCanvasLive(page, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "release-live") return require("./release-live.cjs").releaseLive(page, timeout);
  if (process.env.YUNYI_VISUAL_CASE === "supplier-facts-live") {
    return require("./supplier-facts-live.cjs").supplierFactsLive(page, { workspaceRoot, timeout, verifyWorkspaceRead });
  }
  if (process.env.YUNYI_VISUAL_CASE === "parallel-live") return require("./parallel-live.cjs").parallelLive(page, timeout);
  const editor = page.getByRole("textbox", { name: "消息" });
  if (process.env.YUNYI_VISUAL_CASE === "workspace-online-live") {
    const url = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json";
    const final = page.getByRole("region", {name:"当前回答", exact:true})
      .locator('article[data-author="assistant"][id^="msg-"]');
    const wsPrompt = "先真实联网读取世界银行公开数据（下面是实际 JSON 地址），只用这次读取到的记录，不根据记忆补值。"
      + "给我两张内置图：第一张是中国2020至2022年名义GDP总量，统一按万亿美元四舍五入到两位；"
      + "第二张是基于同一组原始值的2021和2022同比增长率，单位%，四舍五入到两位。"
      + "在正文给出本次读取的原始地址。不要生成网页文件；源没有读到就说明失败，不生成图。\n" + url;
    await editor.fill(wsPrompt);
    const sent = Date.now();
    await editor.press("Enter");
    const first = await Promise.race([
      page.locator(".panel-chart").first().waitFor({timeout}).then(() => "chart"),
      final.waitFor({timeout}).then(() => "final"),
      page.getByRole("button", {name:"重试", exact:true}).first().waitFor({timeout}).then(() => "failed"),
    ]);
    assert.notEqual(first, "failed", "本次实际联网模型请求失败");
    if (first !== "chart") await page.locator(".panel-chart").first().waitFor({timeout:10000});
    console.log("FIRST_ONLINE_CHART_MS", Date.now() - sent);
    await final.waitFor({timeout});
    console.log("FINAL_ONLINE_WORKSPACE_MS", Date.now() - sent);
    const readings = verifyOnlineWorkspace();
    if (!readings.ok) throw new Error("本次没有成功读取官方原始数据：" + readings.state);
    assert.equal(readings.fetches, 1, "同一来源只读取一次");
    assert.equal(readings.chart_deliveries, 0, "不再逐张请求 deliver_visual");
    assert.equal(readings.model_requests, 2, "一轮取数决定，取到后只用一轮完成整组");
    console.log("VERIFIED_WORKSPACE_ROUNDS", JSON.stringify(readings));
    const figures = final.locator(".panel-chart");
    await figures.nth(1).waitFor({timeout:10000}).catch(async error => {
      // Diagnostic counts, not provider responses or generated answer text.
      console.log("ONLINE_CHART_DOM", JSON.stringify(await page.evaluate(() => ({
        all: document.querySelectorAll(".panel-chart").length,
        linked: document.querySelectorAll(".reply-linked-period").length,
        completed: document.querySelectorAll("article[data-author=assistant][data-status=完成]").length,
        failures: document.querySelectorAll(".thread article[data-status=失败]").length,
      }))));
      throw error;
    });
    assert.equal(await figures.count(), 2, "真实联网后应交付总量和同比两张图");
    const facts = [[/GDP|总量/i, ["15", "18.20", "18.32"]], [/同比|增长率/, ["21.37", "0.63"]]];
    for (const [metric, values] of facts) {
      const fig = figures.filter({hasText: metric}).first();
      await openChartData(fig);
      const numbers = (await fig.getByRole("table").getByRole("cell").allTextContents())
        .map(cell => Number(cell.trim().replace(/[,，%]/g, ""))).filter(Number.isFinite);
      for (const value of values) assert(numbers.some(n => Math.abs(n - Number(value)) < 0.013), "图表与官方数值不符：" + metric + " " + value);
    }
    const hrefs = await final.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href")));
    assert(hrefs.some(link => link === url || link?.includes("api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD")), "正式回答应带核验的官方数据地址");
    const linked = final.getByRole("region", {name:"同源数据联动"});
    const select = linked.getByRole("combobox", {name:"查看年份"});
    const readout = linked.getByRole("table", {name:"所选年份的数据"});
    assert.match(await readout.innerText(), /0\.63/);
    const linking = Date.now();
    await select.selectOption("2021");
    assert.match(await readout.innerText(), /21\.37/);
    console.log("LINKED_SELECTION_MS", Date.now() - linking);
    const sourcePlot = figures.filter({hasText:/GDP|总量/i}).first();
    const yearButton = sourcePlot.getByRole("button", {name:/选择 2022/}).first();
    await yearButton.click();
    assert.equal(await select.inputValue(), "2022", "图的数据点和共享年份应双向同步");
    assert.match(await readout.innerText(), /0\.63/);
    const source = "https://example.com/gdp-source-note";
    const openAt = Date.now();
    await editor.fill("在旁边打开网页 " + source + " 并排对照");
    await editor.press("Enter");
    await page.waitForFunction(url => window.__nativePreviewOps?.some(op => op.action === "open" && op.url === url), source, {timeout});
    console.log("LAYOUT_ATTACH_MS", Date.now() - openAt);
    await page.setViewportSize({width:1380,height:900});
    const beforeNarrow = await sourcePlot.elementHandle();
    await editor.fill("把网页放到下面");
    await editor.press("Enter");
    await page.waitForFunction(() => document.querySelector(".scene-grid")?.getAttribute("data-placement") === "stack");
    const rangeAt = Date.now();
    await editor.fill("只看最近两年");
    await editor.press("Enter");
    await linked.getByText("最近 2 年 · 2021–2022").waitFor({timeout:4000});
    console.log("LINKED_RANGE_MS", Date.now() - rangeAt);
    assert.deepEqual(await select.locator("option").allTextContents(), ["2021","2022"]);
    assert(await beforeNarrow.evaluate(el => el.isConnected), "局部重排不重挂原图表");
    assert.equal(await page.evaluate(() => window.__nativePreviewOps.filter(op => op.action === "open").length), 1,
      "调布局和筛选不能重新加载网页");
    await page.setViewportSize({width:700,height:900});
    await page.getByRole("navigation", {name:"切换工作区内容"}).waitFor();
    await page.getByRole("button",{name:"工作内容",exact:true}).click();
    assert.equal(await select.inputValue(),"2022");
    await page.setViewportSize({width:1380,height:900});
    console.log("PASS workspace-online-live", Date.now() - sent, "ms");
    const metricAt = Date.now();
    await editor.fill("真实读取以下世界银行官方接口，计算中国2022年名义GDP的同比，只回答数值和依据，不用画图，保留两位小数。\n" + url);
    await editor.press("Enter");
    const exact = page.getByRole("region", {name:"当前回答", exact:true}).getByText("计算依据（原值）：", {exact:true});
    await exact.waitFor({timeout});
    const verifiedAnswer = exact.locator("xpath=ancestor::article");
    assert.match(await verifiedAnswer.innerText(), /0\.63%/);
    assert(await verifiedAnswer.getByRole("link", {name:/CHN:NY\.GDP\.MKTP\.CD · 2021/}).count(), "应可核对计算基期");
    console.log("PASS verified-metric-live", Date.now() - metricAt, "ms");
    return;
  }
  if (process.env.YUNYI_VISUAL_CASE === "workspace-reuse-live") {
    const question = "把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。";
    await page.setViewportSize({width: 1440, height: 960});
    await editor.fill(question);
    const sent = Date.now();
    await editor.press("Enter");
    const grid = page.getByRole("region", {name: "当前回答", exact: true}).locator("[data-figure-gallery]");
    await grid.locator(".panel-chart").first().waitFor({timeout: 10000});
    const first = Date.now() - sent;
    assert.equal(await grid.locator(".panel-chart").count(), 3);
    const wide = await grid.boundingBox();
    assert(wide?.width > 850, "已有图表应使用主区宽度，不挤在阅读列");
    await page.setViewportSize({width: 700, height: 900});
    assert.equal(await grid.locator(".panel-chart").count(), 3);
    assert(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄窗图表不能横向溢出");
    const firstChart = grid.locator(".panel-chart").first();
    await openChartData(firstChart);
    assert((await firstChart.getByRole("cell", {name:"150", exact:true}).count()) > 0, "重排后数据保持不变");
    assert.equal(await grid.locator(".reply-chart-placeholder").count(), 0, "已有数据不应先画骨架");
    await editor.fill("什么是自由现金流？请一句话说明，不联网、不画图。");
    await editor.press("Enter");
    await page.getByRole("region", { name: "当前回答", exact: true })
      .locator('article[data-author="assistant"][id^="msg-"] .body').filter({hasText:"自由现金流"}).last().waitFor({timeout});
    await grid.waitFor({state:"detached", timeout});
    console.log("PASS workspace-reuse-live first_chart_ms=" + first);
    return;
  }
  if (["multi-chart-budget", "multi-chart-plan-probe", "workspace-numeric-live"].includes(process.env.YUNYI_VISUAL_CASE)) {
    const start = Date.now();
    const basis = "下面是两家虚构公司的财务数据，单位亿元，只用这些数据，不联网。2023/2024/2025 年，甲公司营收 100/124/150，净利润 12/16/21，经营现金流 15/19/26；乙公司营收 88/99/115，净利润 8/11/14，经营现金流 10/13/17。请用一句话确认收到，不出图。";
    const replies = page.locator('article[data-author="assistant"][id^="msg-"]');
    if (process.env.YUNYI_VISUAL_CASE !== "workspace-numeric-live") {
      await editor.fill(basis);
      await editor.press("Enter");
      await replies.last().waitFor({timeout});
    }
    assert.equal(await replies.locator(".panel-chart").count(), 0, "首轮只是登记数据");
    await editor.fill("把两家公司的各种财务信息铺满到整个界面上，主要以图表的形式。");
    const sent = Date.now();
    await editor.press("Enter");
    const firstChart = await Promise.race([
      page.locator(".panel-chart").first().waitFor({timeout}).then(() => true),
      page.getByRole("button", {name: "重试", exact: true}).first().waitFor({timeout}).then(() => false),
    ]);
    assert(firstChart, "整页图表在首图之前失败");
    console.log("FIRST_CHART_MS", Date.now() - sent);
    await page.waitForFunction(() => document.querySelectorAll('article[data-author="assistant"][id^="msg-"] .panel-chart').length >= 3, null, {timeout});
    const figures = replies.last().locator(".panel-chart");
    const charts = await figures.count();
    assert(charts >= 3, "应为营收、净利润、经营现金流生成独立图表");
    const facts = [
      [/营收|营业收入/, ["100", "124", "150", "88", "99", "115"]],
      [/净利润|净利/, ["12", "16", "21", "8", "11", "14"]],
      [/经营.*现金流/, ["15", "19", "26", "10", "13", "17"]],
    ];
    for (const [metric, values] of facts) {
      const figure = figures.filter({hasText: metric}).first();
      await figure.waitFor({timeout});
      await openChartData(figure);
      const cells = (await figure.getByRole("table").getByRole("cell").allTextContents())
        .map(value => value.trim().replace(/[,，]/g, ""));
      for (const expected of values) {
        assert(cells.some(value => value === expected || value.startsWith(expected + " ")), "核对图表数值：" + metric + " " + expected);
      }
    }
    console.log("PASS", process.env.YUNYI_VISUAL_CASE, charts, "charts", Date.now() - start, "ms");
    return;
  }
  const failures = [];
  const extended = [...cases,
    ["weather", "根据这些已知预报说明上海未来几天穿衣和出行，不要联网。12 月 5—10 日最高气温依次为 25、26、18、12、12、11℃，最低依次为 18、15、12、11、7、7℃，7—9 日有小雨。先用 Markdown 二级标题和加粗说明降温，再用内置折线图比较两组数据，图后补出行建议。不要生成网页。"],
    ["compound-reading", "10 万元放 20 年，年化 5% 和 7% 最后差多少？假设固定年化、每年复利且不加本金。先用 Markdown 标题给结论，再用一张内置折线图画两条线，横轴是「第 0 年」「第 5 年」「第 10 年」「第 15 年」「第 20 年」五个分类，纵轴是期末余额（万元，保留两位小数），图后用一段话解释差距为什么扩大。不要生成网页。"],
    ["compound", "在对话里用云仪内置的交互面板解释每月定投的复利。先说明假设，再用折线图、可拖动的月投入金额滑杆和最终金额读数；滑杆必须同时改变读数和图。最后补一句这是示意。不要生成网页。"],
    ["matrix-native-data", "请分别画营业额折线图和订单柱状图，用同一行对照，最后放一张可排序的明细表。只用内置组合面板，不生成网页。三周营业额分别为 22、27、25 万元，订单数为 110、135、124 单。说明两图单位不同。"],
    ["matrix-native-engineering", "请先画架构图，再配一张流程图说明查库存时的请求顺序。只有桌面、查询服务、库存表三部分。用户输入库存编号后，服务检查编号；有效则查询并返回库存，无效则提示重新输入。仅在对话中显示，不生成网页。"],
    ["surface-expand", "请对比等额本金和等额本息两种房贷还款方式。第一种示例前三期是 9000、8700、8400 元，第二种每期都是 8650 元。用内置面板做一张对比图，不用联网，展开对比图"],
    ["surface-expand", "请对比三周的两条交付趋势：甲组 12、18、22 单，乙组 10、17、19 单。用一张内置对照面板并说明差距，不生成网页，展开对比图"],
    ["workspace-read", null], ["workspace-read", null],
    ["workspace-web", "请核对这个来源刚发布的变化，分析它和我最近聊到的「first」有什么关系。来源：https://blog.github.com/ai-and-ml/github-copilot/more-agents-fewer-blind-spots-inside-github-copilot-code-review/"],
    ["workspace-web", null],
  ];
  let workspaceCase = 0;
  for (const [id, input] of extended) {
    if (process.env.YUNYI_VISUAL_CASE && process.env.YUNYI_VISUAL_CASE !== id) continue;
    try {
      let prompt = input;
      let marker = null;
      let project;
      let webUrl;
      if (id === "workspace-web") {
        webUrl = input?.match(/https:\/\/\S+/)?.[0] ?? "https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/grid-template-columns";
        if (!input) {
          project = path.join(workspaceRoot, "projects", "web-comparison");
          fs.mkdirSync(project, {recursive: true});
          marker = "YUNYI-" + randomBytes(5).toString("hex").toUpperCase();
          const file = path.join(project, "README.md");
          fs.writeFileSync(file, `# ${marker}\n\n测试 CSS 网格的本地设计手册。\n`);
          prompt = `先实际读取网页 ${webUrl} ，然后读取本地文件 "${file}"，简要说明网页的主题，并逐字给出本地文件标题。`;
        }
      }
      if (id === "workspace-read") {
        project = path.join(workspaceRoot, "projects", `sample-${++workspaceCase}`, "yunyi");
        fs.mkdirSync(project, {recursive: true});
        marker = "YUNYI-" + randomBytes(5).toString("hex").toUpperCase();
        fs.writeFileSync(path.join(project, "README.md"), `# ${marker}\n\n这是一个离线整理天文观测记录的项目。\n`);
        prompt = workspaceCase === 1
          ? `"${project}" 分析一下，这是一个什么项目？`
          : `这个目录是干嘛的？ "${project}"`;
      }
      console.log("START", id);
      const sentAt = Date.now();
      const previous = page.locator("article[data-author=assistant] .visual-reply");
      const index = await previous.count();
      await editor.fill(prompt);
      await page.locator('button[aria-label="发送"]:enabled').waitFor({ timeout });
      await editor.press("Enter");
      const visual = previous.nth(index);
      if (id === "short-chat") {
        // 阅读界面只展示当前结果，不要求把用户指令再渲染成气泡。
        const reply = page.getByRole("region", { name: "当前回答", exact: true })
          .locator('article[data-author="assistant"][id^="msg-"]');
        const body = reply.locator(".body").first();
        await body.waitFor({ timeout });
        assert((await body.innerText()).trim().length > 3, "缺少回答正文");
        assert.equal(await reply.locator(".panel,.visual-reply").count(), 0);
        console.log("PLAIN_TIMING",JSON.stringify({complete:Date.now()-sentAt}));
        report();
        console.log("PASS OpenCode Go / deepseek-v4.1-flash: 普通问答返回正文");
        continue;
      }
      if (id === "native-funnel") {
        const reply = page.getByRole("region", { name: "当前回答", exact: true })
          .locator('article[data-author="assistant"][id^="msg-"]');
        const figure = reply.locator('figure[data-chart-kind="funnel"]');
        await figure.waitFor({timeout});
        await openChartData(figure);
        const rows = (await figure.getByRole("table").getByRole("row").allTextContents()).join(" ");
        for (const value of ["1000", "260", "80", "50"]) {
          assert.match(rows.replace(/[,，\s]/g, ""), new RegExp(value), "漏斗明细应包含给定规模");
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash: 漏斗图实际渲染且数据明细一致");
        continue;
      }
      const question = page.locator("article[data-author=user]").filter({
        has: page.getByText(prompt, {exact: true}),
      });
      const interactive = ["mixed-panel","compound","web-card"].includes(id);
      if (!interactive) await question.waitFor();
      const reading = page.getByRole("region", {name:"当前回答",exact:true});
      const failed = (interactive ? reading.locator('[data-status="失败"]') : question)
        .getByRole("button", { name: "重试", exact: true });
      const currentReply = interactive ? reading.locator('article[data-author="assistant"][data-status="完成"]').last()
        : question.locator(`xpath=following-sibling::article[1][@data-author='assistant' and starts-with(@id,'msg-')]`);
      async function finalReply() {
        const result = await Promise.race([
          currentReply.waitFor({ timeout }).then(() => "ready"),
          failed.waitFor({ timeout }).then(() => "failed"),
        ]);
        assert.equal(result, "ready", "应用将模型回答标记为失败，可在原问题立即重试");
        return currentReply;
      }
      if (id === "surface-expand") {
        await finalReply();
        const view = page.locator("aside.resource-panel[data-figure]");
        await view.getByRole("figure").first().waitFor({ timeout });
        assert.equal(await view.count(), 1);
        assert.equal(await page.locator(".layout").getAttribute("data-content-mode"), "expanded");
        assert.equal(await view.locator("iframe").count(), 0);
        if (evidence) {
          fs.mkdirSync(evidence, { recursive: true });
          await page.screenshot({ path: path.join(evidence, `surface-expand-${input.includes("房贷") ? "mortgage" : "delivery"}.png`) });
        }
        await view.getByRole("button", { name: "关闭", exact: true }).click();
        await view.waitFor({ state: "detached" });
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", "实际生成并在主区展开内置图表", input.includes("房贷") ? "房贷" : "交付趋势");
        continue;
      }
      if (id === "workspace-web") {
        const reply = await finalReply();
        verifyWebRead(webUrl, !project);
        if (project) {
          verifyWorkspaceRead(project);
          assert((await reply.innerText()).includes(marker), "混合请求未读出独立本地文件");
        }
        assert.doesNotMatch(await reply.innerText(), /指定路径不存在|更正目标路径/);
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", project ? "网页与本地文件各走自己的工具" : "截图原句通过网页工具，不使用本地项目目录");
        continue;
      }
      if (id === "workspace-read") {
        const reply = await finalReply();
        // 随机项目名称只写进临时 README，不出现在用户问题中。
        verifyWorkspaceRead(project);
        assert((await reply.innerText()).includes(marker), "回答未读出本轮目标 README 的真实项目名");
        assert.equal(await page.getByRole("button", {name: /永久授权全部功能/}).count(), 0);
        assert.equal(await question.locator("..").getByText("本地工作目录", {exact: true}).count(), 0);
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "从明确路径读取了隔离项目README");
        continue;
      }
      if (id === "weather" || id === "compound-reading") {
        const reply = await finalReply();
        const chart = reply.locator(".panel-chart").first();
        await chart.locator("canvas, .trend-reader svg, .common-chart svg[role=img]").first().waitFor();
        assert.match(await chart.getByRole("img").getAttribute("aria-label"), /折线图/);
        assert.equal(await reply.locator("iframe").count(), 0);
        assert.equal(await page.locator("aside.resource-panel").count(), 0);
        const order = await reply.locator(":scope > .body, :scope > section.panel").evaluateAll((items) =>
          items.map((item) => item.matches(".panel") ? "panel" : "text"));
        assert(order.indexOf("panel") > 0 && order.lastIndexOf("text") > order.indexOf("panel"));
        await checkReadingLane(reply, page);
        if (id === "compound-reading") {
          const conclusion = await reply.locator(".body").first().innerText();
          assert.match(conclusion.replaceAll(",", ""), /12\.1[67]\s*万|1216[0-9]{2}/, "没有给出复利差额");
        }
        if (id === "compound-reading") await reportRenderedFonts(page, reply);
        const rendered = await reply.locator(":scope > .markdown").allInnerTexts();
        assert(!rendered.some((part) => part.includes("**")), "可见正文仍包含未渲染的加粗标记");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await page.setViewportSize({width: 1360, height: 1120});
          await chart.scrollIntoViewIfNeeded();
          await page.screenshot({path: path.join(evidence, id + "-light.png")});
        }
        await openChartData(chart);
        const values = (await chart.getByRole("table").getByRole("row").all()).slice(1);
        const expected = id === "weather"
          ? [[18, 25], [15, 26], [12, 18], [11, 12], [7, 12], [7, 11]]
          : [0, 5, 10, 15, 20].map((year) => [.05, .07].map((rate) => 10 * (1 + rate) ** year));
        assert.equal(values.length, expected.length);
        for (const [i, row] of values.entries()) {
          const data = await row.getByRole("cell").allInnerTexts();
          const num = data.slice(-2).map((v) => Number(v.replaceAll(",", ""))).sort((a, b) => a - b);
          assert(num.every((v, j) => Number.isFinite(v) && Math.abs(v - expected[i][j]) <= .00501), "折线数据与计算或输入不一致");
        }
        await openChartData(chart);
        await page.setViewportSize({width: 390, height: 845});
        await page.emulateMedia({colorScheme: "dark", reducedMotion: "reduce"});
        await checkReadingLane(reply, page);
        if (evidence) {
          await chart.scrollIntoViewIfNeeded();
          await page.screenshot({path: path.join(evidence, id + "-narrow-dark.png")});
        }
        await page.setViewportSize({width: 1360, height: 900});
        await page.emulateMedia({colorScheme: "light", reducedMotion: "no-preference"});
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "原始数值、原位图文、窄窗深色及内容列对齐");
        continue;
      }
      if (id === "web-card") {
        const reply = await finalReply();
        assert.equal(await failed.count(), 0);
        const card = reply.locator(".web-artifact-card");
        const fullWeb = card.getByRole("button", {name: /^打开预览：/});
        await fullWeb.waitFor();
        assert.equal(await card.count(), 1, "作品入口不可重复");
        assert(!(await card.getByRole("heading").innerText()).match(/\.html?$/i), "标题不应带文件后缀");
        assert.equal(await reply.locator("iframe").count(), 0, "完整站点点击前不能运行内嵌页面");
        const preview = page.locator("aside.resource-panel");
        assert.equal(await preview.count(), 0, "不能自动打开右栏");
        const desktop = await card.boundingBox();
        assert(desktop.width >= 420 && desktop.width <= 480, "桌面作品卡应紧凑");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await page.screenshot({path: path.join(evidence, "web-card-desktop.png")});
        }
        await page.setViewportSize({width:390, height:845});
        await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
        const narrow = await card.boundingBox();
        assert(narrow.width < desktop.width && narrow.x >= 0 && narrow.x + narrow.width <= 390,
          "窄窗作品卡不可溢出");
        if (evidence) await page.screenshot({path: path.join(evidence, "web-card-narrow-dark.png")});
        await fullWeb.focus();
        await fullWeb.press("Enter");
        const iframe = preview.locator("iframe");
        await iframe.waitFor();
        assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
        const frame = preview.frameLocator("iframe");
        await frame.locator("body").waitFor();
        assert((await frame.locator("body").innerText()).trim().length > 15, "完整网页没有正文");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await preview.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "完整网页只在点击后进入沙箱预览");
        continue;
      }
      if (interactive) {
        const liveReply = reading.locator('article[data-author="assistant"]').last();
        const firstText = liveReply.locator(".body").first().waitFor({timeout}).then(()=>Date.now()-sentAt,()=>null);
        const firstControl = liveReply.getByRole("slider").first().waitFor({timeout}).then(()=>Date.now()-sentAt,()=>null);
        const reply = await finalReply();
        const complete = Date.now()-sentAt;
        assert.equal(await failed.count(), 0);
        const text = reply.locator(".body").first();
        await text.waitFor();
        assert((await text.innerText()).trim().length > 3, "缺少回答正文");
        const panel = reply.locator(".panel").first();
        const slider = panel.getByRole("slider").first();
        const plot = panel.locator("canvas, .common-chart svg[role=img], .plot svg, .trend-reader svg[role=img]").first();
        await panel.waitFor({timeout: 6000}).catch(() => {
          throw new Error("最终回答缺少结构化面板");
        });
        await plot.waitFor({timeout: 6000}).catch(() => {
          throw new Error("面板缺少可绘制的图");
        });
        await slider.waitFor({timeout: 6000}).catch(() => {
          throw new Error("面板缺少可操作的滑杆");
        });
        const metric = panel.locator(".panel-metric-value").first();
        const beforeMetric = await metric.innerText();
        const priorValue = await slider.getAttribute("aria-valuenow");
        const priorPlot = await plot.screenshot();
        await slider.press("ArrowRight");
        if (priorValue === await slider.getAttribute("aria-valuenow")) await slider.press("ArrowLeft");
        assert.notEqual(await slider.getAttribute("aria-valuenow"), priorValue, "无法在原回复使用滑杆");
        assert(await graphicChanges(plot, priorPlot), "调速没有改变图形");
        assert.notEqual(await metric.innerText(), beforeMetric, "调速没有改变距离读数");
        if (id === "mixed-panel") {
          const notes = panel.locator(".panel-note");
          await notes.waitFor();
          assert.equal(await notes.getAttribute("data-state"), "closed");
        }
        assert.equal(await reply.locator(".visual-reply").count(), 0, "应使用内置面板而非网页");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await reply.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("INTERACTIVE_TIMING",JSON.stringify({firstText:await firstText,firstControl:await firstControl,complete}));
        report();
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "同条回复有正文、图和有效联动的滑杆");
        continue;
      }
      if (id === "matrix-native-data" || id === "matrix-native-engineering") {
        const reply = await finalReply();
        if (id === "matrix-native-data") {
          const checks = [
            ["折线图", reply.locator('figure[data-chart-kind="line"]').first()],
            ["柱状图", reply.locator('figure[data-chart-kind="bar"]').first()],
            ["订单数 135", reply.getByRole("table").first().getByText("135",{exact:true})],
            ["营业额 27", reply.getByRole("table").first().getByText("27",{exact:true})],
          ];
          await Promise.all(checks.map(async ([label, target]) => {
            await target.waitFor().catch(async (error) => {
              const layout = await reply.evaluate(node => ({
                figures: [...node.querySelectorAll("figure[data-chart-kind]")].map(el => el.dataset.chartKind),
                tables: node.querySelectorAll("table").length,
                unavailable: node.innerText.includes("所需的图形或控件未完整生成"),
              }));
              throw new Error(`未显示${label}；${JSON.stringify(layout)}`, {cause:error});
            });
          }));
          const rows = await reply.getByRole("table").first().locator("tbody tr").evaluateAll(items =>
            items.map(row => [...row.querySelectorAll("td")].map(cell => cell.innerText.trim())));
          assert.equal(rows.length, 3);
          for (const [index, [revenue, orders]] of [[22, 110], [27, 135], [25, 124]].entries()) {
            const [, ...cells] = rows[index];
            const numbers = cells.map(cell => Number(cell.replace(/[,，]/g, "")));
            assert(numbers.includes(revenue) && numbers.includes(orders),
              `第 ${index + 1} 周的两个数值应使用原始输入（预期 ${revenue} 和 ${orders}）`);
          }
          for (const [kind, expected] of [["line", [22, 27, 25]], ["bar", [110, 135, 124]]]) {
            const chart = reply.locator(`figure[data-chart-kind="${kind}"]`).first();
            await openChartData(chart);
            const readout = chart.getByRole("table", {name:"图表数据"});
            const values = await readout.locator("tbody tr td:last-child").allTextContents();
            assert.deepEqual(values.map(value => Number(value.trim().replace(/[,，]/g, ""))), expected,
              `${kind} 数据明细必须与用户输入的三周一致`);
            await openChartData(chart);
          }
        } else {
          const flow = reply.locator(".flow-figure").first();
          const architecture = reply.locator('[data-diagram-kind="architecture"]').first();
          for (const [name, figure] of [["流程图", flow], ["架构图", architecture]]) {
            await figure.locator("[data-diagram-node]").first().waitFor({timeout:7000}).catch(async error => {
              const found = await reply.locator("figure[data-diagram-kind]").evaluateAll(items =>
                items.map(figure => figure.getAttribute("data-diagram-kind")));
              throw new Error(`缺少${name}；实际工程图：${JSON.stringify(found)}`, {cause:error});
            });
          }
          const labels = await architecture.locator("[data-diagram-node] > title").allTextContents();
          assert.equal(labels.length,3,"架构只应包含用户提供的三部分");
          for (const label of [/桌面/, /查询服务/, /库存.*表/]) {
            assert(labels.some(value => label.test(value)), `架构节点遗漏 ${label}；实得 ${labels.join("、")}`);
          }
          const flowLabels = (await flow.locator("[data-diagram-node]").allTextContents()).join("、");
          assert.match(flowLabels, /重(?:新|复)?输入|重输|再次输入/, "无效编号须可重新输入");
          assert.match(flowLabels, /返回.*库存|库存.*结果|显示.*库存|返回.*结果/, "有效编号须返回库存");
          const decision = flow.locator('[data-kind="decision"]').first();
          await flow.locator('[data-flow-layout="elk"]').waitFor();
          const decisionId = await decision.getAttribute("data-diagram-node");
          const paths = await flow.locator("[data-diagram-edge]").evaluateAll(edges =>
            edges.map(edge => edge.getAttribute("data-diagram-edge")));
          assert(paths.filter(path => path.startsWith(decisionId + "/")).length >= 2, "判断节点要连出两条分支");
          if (evidence) {
            fs.mkdirSync(evidence,{recursive:true});
            await architecture.screenshot({path:path.join(evidence,id+"-architecture.png")});
            await flow.screenshot({path:path.join(evidence,id+"-flow.png")});
          }
        }
        assert.doesNotMatch(await reply.innerText(), /"component"|"nodes"|FlowNode\(|所需的图形或控件未完整生成/);
        assert.equal(await reply.locator("iframe").count(),0);
        if (evidence) {
          fs.mkdirSync(evidence,{recursive:true});
          await page.screenshot({path:path.join(evidence,id+".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "实际生成并保留组合类型");
        continue;
      }
      if (id === "openui-flow-request" || id === "openui-flow-branch") {
        const reply = await finalReply();
        const openUiFigures = reply.locator("[data-yunyi-openui] .panel-diagram");
        const figure = openUiFigures.first();
        await figure.waitFor({timeout: 8000}).catch(async () => {
          throw new Error(
            "完成后没有 OpenUI 流程图；内置图 " + await reply.locator(".panel-diagram").count() +
            "，OpenUI 区块 " + await reply.locator("[data-yunyi-openui]").count(),
          );
        });
        const svg = figure.locator(".diagram-viewport");
        const minEdges = id.endsWith("branch") ? 3 : 1;
        // SVG straight connectors can have a zero-height/width geometry box even
        // when painted. Assert the actual stroked paths, not visibility of a <g>.
        const edgeSelector = "[data-diagram-edge] path.react-flow__edge-path";
        await svg.locator(edgeSelector).first().waitFor({state: "attached"});
        const renderedEdges = await svg.locator(edgeSelector).evaluateAll(paths => paths.filter(path => {
          const ink = getComputedStyle(path);
          return path.getTotalLength() > 0 && ink.visibility === "visible" && ink.display !== "none"
            && Number(ink.opacity) > 0 && Number(ink.strokeOpacity) > 0
            && ink.stroke !== "none" && Number.parseFloat(ink.strokeWidth) > 0;
        }).length);
        assert(renderedEdges >= minEdges, "有效可绘制的流程连线不足：" + renderedEdges);
        assert(await svg.locator("[data-diagram-node]").count() >= (id.endsWith("branch") ? 4 : 2));
        assert.doesNotMatch(await reply.innerText(), /"component"|"nodes"|FlowNode\(|未能.*(?:生成|显示)/);
        assert.equal(await reply.locator("iframe").count(), 0);
        if (id.endsWith("branch")) {
          const canvas = (await svg.textContent()).replace(/\s+/g, "");
          for (const word of ["退款", "7", "人工", "是", "否"]) assert(canvas.includes(word), "分支缺少：" + word);
        }
        await page.reload();
        await figure.waitFor().catch(async () => {
          throw new Error("重载后原回答的流程图不可见；回答 " + await reply.count() +
            "，可见流程图 " + await page.locator("[data-yunyi-openui] .panel-diagram").count());
        });
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await reply.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "流程图和连线可见，重开恢复且无协议源码");
        continue;
      }
      if (id === "native-bar") {
        const reply = await finalReply();
        const chart = reply.locator('figure[data-chart-kind="bar"]');
        await chart.locator(".plot svg").waitFor();
        assert.equal(await reply.locator("iframe").count(), 0);
        await chart.getByText("— 表示缺失数据，不是 0。",{exact:true}).waitFor();
        await chart.getByRole("status").getByText("第二周",{exact:true}).waitFor();
        await openChartData(chart);
        const table = chart.getByRole("table",{name:"图表数据"});
        assert.equal(await table.getByRole("row").count(),5);
        for (const [i, value] of ["4", "-2", "0", "—"].entries()) {
          assert.equal((await table.getByRole("row").nth(i+1).getByRole("cell").last().innerText()).trim(),value);
        }
        await table.getByRole("button",{name:/选择 第一周/}).press("Enter");
        await chart.getByRole("status",{name:/已选：.*第一周.*4 万元/}).waitFor();
        if (evidence) {
          fs.mkdirSync(evidence, {recursive:true});
          await chart.screenshot({path:path.join(evidence, "native-bar.png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "带符号值、零与缺失、数据重点、键盘点选");
        continue;
      }
      if (["native-flow", "native-trend", "openui-trend"].includes(id)) {
        const reply = await finalReply();
        const visualBlock = reply.locator(id === "native-flow" ? "section.panel .panel-diagram" : "section.panel .panel-chart").first();
        await visualBlock.waitFor({timeout: 7000});
        assert.equal(await reply.locator("iframe").count(), 0);
        if (id === "openui-trend") {
          await reply.locator("[data-yunyi-openui] .panel-chart").waitFor();
          assert.equal(await reply.locator("code.language-yunyi-openui").count(), 0);
        }
        if (id === "native-flow") {
          const svg = visualBlock.locator(".diagram-viewport");
          await svg.locator("[data-diagram-edge]").first().waitFor();
          assert(await svg.locator("[data-diagram-edge]").count() >= 4, "目录的分支未完整表达");
          const readable = visualBlock.locator(".diagram-transcript");
          await visualBlock.locator("[aria-label=图形选项]").click();
          await visualBlock.page().getByRole("menuitemcheckbox",{name:"查看文字结构"}).click();
          assert.match(await readable.innerText(), /默认.*目录/);
        } else {
          await visualBlock.locator("canvas, .common-chart svg[role=img], .trend-reader svg[role=img]").waitFor();
          // The vendor SVG can use English accessibility strings. The production
          // figure carries the actual typed selected chart independent of renderer.
          assert.equal(await visualBlock.getAttribute("data-chart-kind"), "line");
          await visualBlock.getByRole("img").first().waitFor();
          await openChartData(visualBlock);
          const table = visualBlock.getByRole("table");
          const rows = await table.getByRole("row").allTextContents();
          const expected = ["20", "35", "27", "51", "49"];
          assert.equal(rows.length, expected.length + 1);
          for (const [index, value] of expected.entries()) {
            const values = (await table.getByRole("row").nth(index + 1).getByRole("cell").last().innerText()).trim();
            assert.equal(values.replaceAll(",", ""), value);
          }
        }
        const order = await reply.locator(".body, section.panel").evaluateAll((items) =>
          items.map((item) => item.matches(".panel") ? "panel" : "text"));
        assert(order.indexOf("panel") > 0 && order.lastIndexOf("text") > order.indexOf("panel"), "图没有插在说明文字之间");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await reply.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "未提示画图，模型在正文之间主动插入有效内置图");
        continue;
      }
      const outcome = await Promise.race([
        visual.waitFor({ timeout }).then(() => "visual"),
        failed.waitFor({ timeout }).then(() => "failed"),
      ]);
      if (outcome === "failed") {
        const error = await failed.locator("..").innerText();
        // 输出应用的预定义错误类别，不记录提供方原始正文。
        const status = /HTTP (\d{3})/.exec(error)?.[1];
        const known = ["供应商拒绝认证", "等待模型回答超时", "无法连接供应商", "模型没有完整生成网页参数",
          "本地执行失败", "上下文容量不足", "工具参数被截断", "达到单次输出上限",
          "供应商未返回文字", "供应商返回无法处理的响应", "内容过滤中断", "没有返回结果"].find((entry) => error.includes(entry));
        throw new Error(`模型请求失败：${known ?? (status ? "HTTP " + status : "应用未知错误")}`);
      }
      const iframe = visual.locator("iframe");
      await iframe.waitFor();
      assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
      const frame = visual.frameLocator("iframe");
      const artwork = frame.locator("svg, canvas").first();
      await artwork.waitFor();
      const slider = frame.getByRole("slider").first();
      await slider.waitFor({timeout: 16000});
      const handle = await slider.elementHandle();
      await (await handle.ownerFrame()).waitForFunction(
        (el) => el.getBoundingClientRect().bottom <= window.innerHeight && window.scrollY === 0,
        handle, { timeout: 3000 },
      );
      const art = await artwork.boundingBox();
      const control = await slider.boundingBox();
      const host = await iframe.boundingBox();
      assert(art.width >= 150 && art.height >= 90, `${id} 主图面积不足`);
      assert(art.y >= host.y - 1 && art.y + art.height <= host.y + host.height + 1
        && control.y >= host.y - 1 && control.y + control.height <= host.y + host.height + 1, `${id} 主图和操作未同时进入演示首屏`);
      const before = await slider.inputValue();
      const beforeGraphic = await artwork.screenshot();
      await slider.press("ArrowRight");
      if (before === await slider.inputValue()) await slider.press("ArrowLeft");
      assert.notEqual(await slider.inputValue(), before, `${id} 无法操作滑杆`);
      assert(await graphicChanges(artwork, beforeGraphic), `${id} 操作后主图没有变化`);
      const changed = await slider.inputValue();
      await page.locator("article[data-author=assistant][id^='msg-']").filter({ has: page.locator(".visual-reply") })
        .waitFor({ timeout });
      assert.equal(await slider.inputValue(), changed, "回复完成时重挂了网页控件");
      const reply = visual.locator("xpath=ancestor::article");
      assert.equal(await reply.locator(".visual-notes[data-state=open]").count(), 0);
      if (evidence) {
        fs.mkdirSync(evidence, {recursive: true});
        await visual.screenshot({path: path.join(evidence, id + ".png")});
      }
      console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "内嵌主图、首屏控件、键盘操作改变图形，说明默认收起");
    } catch (error) {
      failures.push(id);
      report();
      // 只输出断言摘要，不把模型网页、运行环境或凭据写入日志。
      console.error("FAIL", id, error.name, String(error.message).split("\n")[0].slice(0, 160));
    }
  }
  assert.deepEqual(failures, [], "真实视觉验收失败");
}

module.exports = { visualLive, checkReadingLane };
