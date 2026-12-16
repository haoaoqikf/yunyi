const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function visualWorkspace(page, data) {
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const editor = page.getByRole("textbox", {name:"消息"});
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
}

module.exports = {visualWorkspace};
