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
  await editor.fill("用整页说明经营表现，先给可核对的结论，再展示不同指标。");
  await editor.press("Enter");
  const grid = page.getByRole("region", {name:"当前回答", exact:true}).locator(".reply-visual-workspace");
  await grid.locator(".reply-chart-placeholder").nth(1).waitFor();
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
  await page.getByText("核对完成：营收由五增至七，尚无净利润数据。", {exact:true}).waitFor();
  await page.setViewportSize({width:700,height:900});
  assert(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  console.log("PASS visual-workspace: text → two placeholders → one verified chart → stable result plus missing note");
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
