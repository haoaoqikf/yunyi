const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function visualWorkspace(page, data) {
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const editor = page.getByRole("textbox", {name:"消息"});
  const reading = page.getByRole("region", {name:"当前回答", exact:true});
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
    const plots = result.locator(".panel-chart");
    await plots.nth(expected.length-1).waitFor();
    assert.equal(await plots.count(), expected.length);
    assert.equal(await result.getByLabel("图表工作区", {exact:true}).count(), 0);
    console.log("PASS direct chart visible", expected.length, Date.now()-t, "ms");
    for (const [i, numbers] of expected.entries()) {
      const fig = plots.nth(i);
      await fig.locator("[aria-label=图表选项]").click();
      await page.getByRole("menuitemcheckbox",{name:"数据",exact:true}).click();
      const values = (await fig.getByRole("table").getByRole("cell").allTextContents())
        .map(value=>Number.parseFloat(value.replace(/[，,]/g,"")));
      for (const number of numbers) assert(values.includes(number), "直接图数据不符: "+number);
    }
  }
  await editor.fill("分析一下经营质量，先说结论，再比较营收、利润和经营现金流。");
  await editor.press("Enter");
  const grid = page.getByRole("region", {name:"当前回答", exact:true}).locator(".reply-visual-workspace");
  await grid.locator(".reply-chart-placeholder").nth(2).waitFor();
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
  assert(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const revenue = await ready.elementHandle();
  await ready.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"数据",exact:true}).click();
  await ready.getByRole("table").getByText("2023Q4",{exact:true}).waitFor();
  await editor.fill("只看最近四季");
  await editor.press("Enter");
  await page.getByText("图表显示最近 4 季；正文保留原分析。",{exact:true}).waitFor();
  // Consecutive calendar quarters, not the last four rows. A missing Q1 stays missing.
  assert.deepEqual(await ready.getByRole("table").locator("tbody tr td:first-child").allTextContents(),
    ["2024Q2","2024Q3","2024Q4"]);
  assert(await revenue.evaluate(el => el.isConnected));
  await editor.fill("恢复全部季度");
  await editor.press("Enter");
  await ready.getByRole("table").getByText("2023Q4",{exact:true}).waitFor();
  assert(await revenue.evaluate(el => el.isConnected));
  console.log("PASS visual-workspace: text → three placeholders → independent charts, stable ranges and missing note");
  await page.setViewportSize({width:1400,height:900});
  await editor.fill("分析虚构试验两周的产量、耗水和损耗。只用样例，不联网。");
  await editor.press("Enter");
  const firstFigure = reading.locator('[data-chart-slot="产量"] .panel-chart');
  await firstFigure.waitFor();
  assert.equal(await grid.count(), 0);
  const firstNode = await firstFigure.elementHandle();
  fs.writeFileSync(path.join(data, "promote-answer"), "");
  await grid.locator('[data-chart-slot="损耗"] .panel-chart').waitFor();
  await reading.getByText("明细和说明保留在图之后。",{exact:true}).waitFor();
  assert(await firstNode.evaluate(el => el.isConnected));
  const order = await reading.evaluate(el => {
    const section = el.querySelector(".reply-visual-workspace");
    const summary = [...el.querySelectorAll("p")].find(node => node.textContent === "样例产量增加。");
    const details = [...el.querySelectorAll("p")].find(node => node.textContent === "明细和说明保留在图之后。");
    return !!section && !!summary && !!details
      && !!(summary.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)
      && !!(section.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert(order);
  console.log("PASS automatic-chart-promotion: same first chart instance, summary above and notes below");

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
  await page.getByRole("menuitemcheckbox", {name:"数据", exact:true}).click();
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
  await editor.fill("只看最近两年");
  await editor.press("Enter");
  await linked.getByText("最近 2 年 · 2021–2022").waitFor();
  assert.deepEqual(await select.locator("option").allTextContents(), ["2021","2022"]);
  assert(await first.evaluate(el => el.isConnected), "裁剪范围保持原图表实例");
  await editor.fill("查看全部年份");
  await editor.press("Enter");
  assert.deepEqual(await select.locator("option").allTextContents(), ["2020","2021","2022"]);
  console.log("PASS verified-linked-period: 排除无基期的同比，保留图表，局部切换时间范围");
}

module.exports = {visualWorkspace};
