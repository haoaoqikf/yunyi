const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function approvedDesign(page) {
  await page.setViewportSize({width: 1440, height: 1040});
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息" });
  await editor.fill("10 万元放 20 年，年化 5% 和 7% 会差多少？请用内置折线图。");
  await editor.press("Enter");
  const reply = page.locator('article[data-author="assistant"][id^="msg-"]').last();
  const figure = reply.getByRole("figure", { name: "资产增长趋势" });
  const chart = figure.getByRole("slider", { name: "查看年份数据" });
  await chart.waitFor();
  assert.match(await figure.locator(".trend-result").innerText(), /12\.2\s*万元/);
  assert.match(await figure.getByRole("complementary", {name:"核心洞察"}).innerText(), /72%[\s\S]*3\.4 万元[\s\S]*8\.8 万元/);
  assert.equal(await figure.locator(".openui-line-chart-crosshair-line").evaluate(el => getComputedStyle(el.parentElement).opacity), "0");
  await chart.press("ArrowLeft");
  assert.equal(await chart.getAttribute("aria-valuenow"), "19");
  const marks = figure.locator(".openui-line-chart-x-tick:not([data-yunyi-hidden-tick])");
  await page.waitForFunction(() => document.querySelectorAll(".trend-reader .openui-line-chart-x-tick:not([data-yunyi-hidden-tick])").length === 5);
  await marks.filter({ hasText: /^20$/ }).waitFor();
  assert.equal(await marks.count(), 5, "桌面年轴不能密铺每一个年份");
  const middle = await marks.filter({ hasText: /^10$/ }).boundingBox();
  const graph = await chart.boundingBox();
  await page.mouse.move(middle.x + middle.width / 2, graph.y + graph.height / 2);
  assert.match(await chart.getAttribute("aria-valuetext"), /第 10 年.*19\.7.*16\.3/);
  await page.mouse.move(1, 1);
  await chart.press("Escape");
  assert.equal(await chart.getAttribute("aria-valuenow"), "20");
  await chart.blur();
  await reply.getByRole("heading",{ name:"为什么差距越拉越大？"}).waitFor();
  const lane = await figure.evaluate((el) => [
    el.getBoundingClientRect().width,
    el.getBoundingClientRect().left - document.querySelector(".composer").getBoundingClientRect().left,
    document.querySelector(".toolbar").getBoundingClientRect().height,
    document.querySelector(".composer").getBoundingClientRect().height,
  ]);
  assert(lane[0] >= 959 && Math.abs(lane[1]) <= 1 && lane[2] === 64 && lane[3] >= 60, `桌面布局：${lane}`);
  await page.locator(".thread").evaluate(el => {el.scrollTop = 0;});
  const lastParagraph = await reply.getByText("按固定年化收益率计算，不追加投入，不计税费。",{exact:true}).boundingBox();
  const composer = await page.locator(".composer").boundingBox();
  assert(lastParagraph.y + lastParagraph.height < composer.y, "完整回答应能在 1440×1040 阅读");
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  if (evidence) {
    fs.mkdirSync(evidence, {recursive:true});
    await page.screenshot({path:path.join(evidence,"approved-design.png"),animations:"disabled"});
  }
  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
  await figure.getByText("72%", {exact:true}).waitFor();
  assert(await page.evaluate(() => document.documentElement.clientWidth === document.documentElement.scrollWidth));
  assert.equal(await page.locator("aside.resource-panel").count(),0);
  await page.reload();
  await figure.getByText("72%", {exact:true}).waitFor();
  await editor.fill("比较两组复利，但其中缺失一个中点。请用内置折线图。");
  await editor.press("Enter");
  const fallback = reply.getByRole("figure", {name:"资产增长趋势"});
  await page.waitForFunction(() => document.querySelectorAll('article[data-author=assistant][id^=msg-]').length === 2);
  await fallback.locator(".common-chart .openui-line-chart-line").first().waitFor();
  assert.equal(await fallback.getByRole("complementary", {name:"核心洞察"}).count(),0);
  await page.setViewportSize({width:1440,height:1040});
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await editor.fill("做一个可调年限的复利试算");
  await editor.press("Enter");
  const adjustable = reply.getByRole("figure", {name:"调整年限后的资产"});
  const slider = reply.getByRole("slider", {name:"投资年限", exact:true});
  await adjustable.locator("[data-openui-chart]").waitFor();
  await slider.waitFor();
  assert.equal(await slider.getAttribute("aria-valuetext"), "20 年");
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuetext"), "21 年");
  assert.match(await adjustable.locator(".trend-result").innerText(), /13\.5\s*万元/);
  const chartControl = adjustable.getByRole("slider", {name:"查看年份数据"});
  await chartControl.press("Home");
  await chartControl.press("ArrowRight");
  await chartControl.press("Enter");
  await adjustable.getByText(/已选：年化 7%/).waitFor();
  const table = reply.getByRole("table", {name:"已知年份明细"});
  await table.getByRole("button",{name:"年化 7% 的余额"}).click();
  await table.getByRole("button",{name:"年化 7% 的余额"}).click();
  const selectedRow = table.getByRole("row").nth(1);
  assert.match(await selectedRow.innerText(), /10 年/);
  await selectedRow.press("Enter");
  await reply.getByText(/已选：10 年/).waitFor();
  assert.match(await adjustable.locator(".trend-result").innerText(), /21 年后的差额/);
  await reply.getByRole("button", {name:"重置参数"}).click();
  await adjustable.getByText("20 年后的差额").waitFor();
  await slider.press("ArrowRight");
  await adjustable.getByText("21 年后的差额").waitFor();
  await page.reload();
  await adjustable.getByText("20 年后的差额").waitFor(); // 历史按已有产品规则重读默认值
  console.log("PASS 已验收设计：实跑复利、分段贡献、键盘读数、窄窗深色及历史恢复；实跑滑杆更新、图表点选和表格排序/选择");
}
module.exports = { approvedDesign };
