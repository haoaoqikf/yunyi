const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function progressive(page, { data }) {
  const advance = (index) => fs.writeFileSync(path.join(data, `advance-${index}`), "");
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息" });
  await editor.fill("用内置面板演示杠杆，给我说明、图形、控件和配重比较。");
  await editor.press("Enter");
  const reply = page.locator("article[data-author=assistant]").first();
  const panel = reply.getByRole("region", { name: "杠杆实验" });
  const slider = panel.getByRole("slider", { name: "动力臂" });

  await reply.getByText("动力臂越长，所需的力越小。", { exact: true }).waitFor();
  assert.equal(await panel.count(), 0, "正文先就绪");
  advance(1);

  const chart = panel.locator("canvas").first();
  await chart.waitFor();
  assert.equal(await slider.count(), 0, "只有完成的图形节点进入面板");
  const chartHandle = await chart.elementHandle();
  advance(2);

  await slider.waitFor();
  const sliderHandle = await slider.elementHandle();
  const metric = panel.locator(".panel-metric-value");
  const before = await metric.innerText();
  await slider.press("ArrowRight");
  const selected = await slider.inputValue();
  assert.notEqual(await metric.innerText(), before, "流式面板的滑块和读数已联动");
  assert.equal(await panel.getByText("忽略摩擦。").count(), 0);
  advance(3);

  const explanation = panel.locator("details.panel-note");
  await explanation.waitFor();
  assert.equal(await explanation.getAttribute("open"), null, "说明默认收起");
  await explanation.locator("summary").click();
  await panel.getByText("忽略摩擦。", { exact: true }).waitFor();
  const bar = reply.getByRole("region", { name: "三组配重" });
  const dataTable = bar.locator(".panel-readout");
  await dataTable.locator("summary").click();
  await dataTable.getByRole("cell", { name: "乙", exact: true }).waitFor();
  assert.equal(await dataTable.getByRole("cell", { name: "丙", exact: true }).count(), 0, "未配对的分类不补零");
  assert.equal(await slider.inputValue(), selected, "补充说明到达后不重置已操作参数");
  advance(4);

  await dataTable.getByRole("cell", { name: "丙", exact: true }).waitFor();
  await page.locator("article[data-author=assistant][id^=msg-]").first().waitFor();
  assert.equal(await slider.inputValue(), selected, "最终回复继续使用已操作的面板");
  assert.notEqual(await explanation.getAttribute("open"), null, "说明的展开状态也保留");
  assert.equal(await chartHandle.evaluate((el) => el.isConnected), true, "图表实例不重挂");
  assert.equal(await sliderHandle.evaluate((el) => el.isConnected), true, "控件不重挂");
  const diagram = reply.getByRole("region", { name: "目录决策" });
  await diagram.locator("svg").waitFor();
  assert.equal(await diagram.locator("svg").getByText("否", { exact: true }).count(), 1, "流程图表达分支");
  const comparison = reply.getByRole("table", { name: "核对时间" });
  await comparison.getByRole("button", { name: "耗时" }).click();
  assert.match(await comparison.getByRole("row").nth(1).innerText(), /默认/);
  const step = reply.getByText("核对选择", { exact: false });
  await step.click();
  await reply.getByText("看本次保存的位置。", { exact: true }).waitFor();
  const engineering = reply.getByRole("region", { name: "工程资料" });
  await engineering.locator("[data-gantt-band]").first().waitFor();
  await engineering.locator("[data-er-field='message_id']").waitFor();
  assert.equal(await engineering.locator("[data-er-cardinality=to]").textContent(), "0..*");
  const order = await reply.locator(".body, section.panel").evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label") ?? item.textContent.trim()));
  assert.deepEqual(order, [
    "动力臂越长，所需的力越小。", "杠杆实验", "下面比较三组配重。", "三组配重",
    "再看保存目录的分支。", "目录决策", "核对时间", "下一步", "最后核对选中的目录。", "工程资料", "图后的说明仍按原顺序显示。",
  ]);
  await page.reload();
  const restored = page.locator("article[data-author=assistant][id^=msg-]").first();
  await restored.getByRole("region", { name: "目录决策" }).locator("svg").waitFor();
  assert.deepEqual(await restored.locator(".body, section.panel").evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label") ?? item.textContent.trim())), order);
  console.log("PASS 真实核心流式链路：正文→图→控件→说明；柱图只见已配对数据，参数保留至最终回答");
}

module.exports = { progressive };
