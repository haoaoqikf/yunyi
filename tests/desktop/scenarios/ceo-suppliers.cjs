const assert = require("node:assert/strict");

exports.reviewSuppliers = async function reviewSuppliers(page, { ask, upload, record, tasks, summary, calls, rpc }) {
  await upload("商用航天报价.csv", "供应商,报价（元）,履约范围,来源,预算（元）\n晨光,180000,含逐批验收报告,Q-2026-A 条款 4,200000\n滨浦,180000,仅厂门交货,Q-2026-B 条款 8,160000\n",
    "用这份报价查看商用航天的供应商和预算。");
  await summary.getByText(/原始视图/).waitFor();
  const table = tasks.getByRole("table", { name: "分析结果" });
  const left = table.getByRole("row", { name: /晨光/ });
  const right = table.getByRole("row", { name: /滨浦/ });
  await left.getByRole("cell", { name: "180000", exact: true }).waitFor();
  await right.getByRole("cell", { name: "180000", exact: true }).waitFor();
  const sourceYuan = Number(await left.getByRole("cell", { name: "180000", exact: true }).textContent());
  await left.getByRole("cell", { name: "含逐批验收报告", exact: true }).waitFor();
  await right.getByRole("cell", { name: "仅厂门交货", exact: true }).waitFor();
  record(52, "同价两份报价显示不同交付范围", "实际两行都是 180000，履约条款分别为逐批验收与厂门交货");
  await right.getByRole("button", { name: "核对", exact: true }).click();
  const detail = page.getByRole("complementary", { name: "分析依据", exact: true });
  await detail.locator("[data-slot=disclosure]").filter({ hasText: "CSV 第 3 行" }).locator(".disclosure-trigger").click();
  await detail.getByText(/来源：Q-2026-B 条款 8/).waitFor();
  record("supplier-clause-readout", "从差异行能看到对应条款编号", "右侧打开 CSV 第 3 行证据，显示 Q-2026-B 条款 8；正式合同 PDF 跳转未验", "partial");

  const latest = async () => (await rpc("timeline")).structuredAnalyses[0];
  const original = await latest();
  const controls = tasks.locator(".structured-csv-controls");
  await controls.locator(".disclosure-trigger").click();
  await controls.getByLabel("汇总数值列").selectOption("报价（元）");
  await controls.getByLabel("按列分组").selectOption("供应商");
  await controls.getByLabel("对照列").selectOption("预算（元）");
  await controls.getByLabel("显示金额单位").selectOption("万元");
  const apply = controls.getByRole("button", { name: "应用", exact: true });
  await apply.click();
  await summary.getByText(/报价（万元）合计：36.*预算（万元）合计：36.*100%/).waitFor();
  const group = await latest();
  assert.equal(group.id, original.id);
  assert.deepEqual(group.rows.map(({ values: { group, value, target } }) => [group, value, target]),
    [["晨光", "18", "20"], ["滨浦", "18", "16"]]);
  assert.deepEqual(group.visualEvidence, group.rows.map(({ key }, index) => ({ path: "", index, rowKey: key })));
  const budget = tasks.getByRole("figure", { name: "分组汇总", exact: true });
  const menu = budget.locator('button[aria-haspopup=menu][aria-label="图表选项"]');
  await menu.press("Enter");
  await budget.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).press("Enter");
  const budgetData = budget.getByRole("table", { name: "图表数据", exact: true });
  await budgetData.getByRole("columnheader", { name: /对照.*预算.*万元/ }).waitFor();
  const pick = async (supplier, amount, line, other, clause) => {
    const select = budgetData.getByRole("button", {
      name: new RegExp(`^选择 ${supplier}.*对照.*预算.* ${amount}$`),
    });
    await select.press("Enter");
    assert.equal(await select.getAttribute("aria-pressed"), "true");
    const row = detail.locator("[data-slot=disclosure]").filter({ hasText: `CSV 第 ${line} 行` });
    await row.waitFor();
    if (await row.getAttribute("data-state") === "closed") await row.locator(".disclosure-trigger").press("Enter");
    await row.getByText(new RegExp(clause)).waitFor();
    assert.equal(await detail.getByText(`CSV 第 ${other} 行`, { exact: false }).count(), 0);
  };
  await pick("晨光", 20, 2, 3, "Q-2026-A 条款 4");
  await pick("滨浦", 16, 3, 2, "Q-2026-B 条款 8");
  await controls.getByLabel("筛选列").selectOption("供应商");
  await controls.getByLabel("等于", { exact: true }).fill("晨光");
  await apply.click();
  await summary.getByText(/报价（万元）合计：18.*预算（万元）合计：20.*90%/).waitFor();
  assert.equal(await table.getByRole("rowheader", { name: "滨浦", exact: true }).count(), 0);
  assert.equal(await detail.getByText("CSV 第 3 行", { exact: false }).count(), 0);
  const filtered = await latest();
  assert.equal(filtered.id, original.id);
  assert.equal(filtered.version, group.version + 1);
  assert.deepEqual(filtered.rows[0].evidence[0].resource, group.rows[0].evidence[0].resource);
  record(51, "同价供应商仍有各自预算；选择与筛选联动到正确原始记录",
    "实际 CSV 柱图和表显示晨光 18/20、滨浦 18/16 万元；键盘切换预算柱定位正确 CSV 批注，筛晨光后 90%、滨浦与其来源同时移除");

  // Only the test model generates these known display inputs; the actual renderer and data readout are production.
  await ask("把商用航天预算的变动画成瀑布图，标注演练假设。");
  const plot = page.getByRole("figure", { name: "预算调整桥接", exact: true });
  await plot.waitFor();
  await plot.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await plot.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).click();
  const values = plot.getByRole("table", { name: "图表数据", exact: true });
  await values.getByRole("columnheader", { name: /累计值.*万元/ }).waitFor();
  assert.equal(await values.getByRole("row", { name: /基准/ }).getByRole("cell").last().innerText(), String(sourceYuan / 10000));
  record("unit-readout", "原报价以元呈现、预算图按万元核对", "独立复算 180000 / 10000 = 18，实际预算图读数显示 18 万元；未验自动换算或切换单位", "partial");
  await values.getByRole("row", { name: /配送扣减.*[−-]1/ }).waitFor();
  await values.getByRole("row", { name: /不变项.*0/ }).waitFor();
  record(55, "瀑布图不用只靠颜色理解扣减", "读数表明示扣减 −1 和真实零；图表单位为万元");
  await page.getByText("供应预算以两份报价原件为事实；调整幅度为演练假设。", { exact: true }).waitFor();
  record(57, "摘要在界面区分事实和假设", "文字与图形保持独立；事实判定由受控模型提供，未验模型自主检索", "partial");
  const before = calls.length;
  await ask("只写邮件草稿，请勿发送。");
  await page.getByRole("heading", { name: "未发送的邮件草稿", exact: true }).waitFor();
  await page.getByText(/请分别确认验收报告和配送范围/).waitFor();
  assert(!calls.slice(before).some(call => /mail\.send|email\.send|high_impact\.act/.test(call.method)));
  record(59, "邮件请求只产生可读草稿", "未发送标题和文本可见，没有发出邮件执行请求；未接入真实邮箱");
};
