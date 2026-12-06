const assert = require("node:assert/strict");

exports.reviewTimeWindows = async function reviewTimeWindows(page, { upload, tasks, summary, record, rpc }) {
  await upload("时间采样记录.csv", [
    "采样时间,利用率（%）",
    "2026-12-06T08:07:00+08:00,90",
    "2026-12-06T00:12:00Z,",
    "2026-12-06T08:02:00+08:00,60",
    "2026-12-06T00:11:00Z,0",
    "2026-12-06T00:04:00Z,80",
  ].join("\n"), "打开本地利用率采样 CSV。");
  await summary.getByText(/原始视图/).waitFor();
  const csv = tasks.locator(".structured-csv-controls");
  await csv.locator("summary").click();
  await csv.getByLabel("汇总数值列").selectOption("利用率（%）");
  await csv.getByLabel("按列分组").selectOption("采样时间");
  const windowSize = csv.getByLabel("时间窗口", { exact: true });
  const apply = csv.getByRole("button", { name: "应用", exact: true });
  const results = tasks.getByRole("table", { name: "分析结果", exact: true });
  const chart = tasks.getByRole("figure", { name: "分时均值", exact: true });
  const match = (table, time) => table.getByRole("row", { name: new RegExp(time) });
  const recent = async () => (await rpc("timeline")).structuredAnalyses[0];
  async function chartReadout() {
    const data = chart.getByRole("table", { name: "图表数据", exact: true });
    if (!await data.isVisible()) {
      await chart.locator('summary[aria-label="图表选项"]').click();
      await chart.getByRole("button", { name: "数据", exact: true }).click();
    }
    await data.waitFor();
    return data;
  }

  await windowSize.selectOption("5");
  await apply.click();
  await summary.getByText(/每 5 分钟 · 3 个窗口/).waitFor();
  await match(results, "00:00Z").getByRole("cell", { name: "70", exact: true }).waitFor();
  await match(results, "00:05Z").getByRole("cell", { name: "90", exact: true }).waitFor();
  assert.equal(await match(await chartReadout(), "00:05Z").getByRole("cell").last().innerText(), "90");
  const before = await recent();

  await windowSize.selectOption("10");
  await apply.click();
  await summary.getByText(/每 10 分钟 · 2 个窗口/).waitFor();
  const restated = match(results, "00:00Z");
  await restated.getByRole("cell", { name: "76.666667", exact: true }).waitFor();
  assert.equal(await match(await chartReadout(), "00:00Z").getByRole("cell").last().innerText(), "76.666667");
  assert.equal(await match(results, "00:05Z").count(), 0);
  const zero = match(results, "00:10Z");
  await zero.getByRole("cell", { name: "0", exact: true }).waitFor();
  await zero.getByRole("cell", { name: "1", exact: true }).waitFor();
  const after = await recent();
  assert.equal(after.id, before.id);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.evidence[0].resource.id, before.evidence[0].resource.id);
  await restated.getByRole("button", { name: "核对", exact: true }).click();
  const right = page.getByRole("complementary", { name: "分析依据", exact: true });
  for (const line of [2, 4, 6]) await right.getByText(new RegExp("CSV 第 " + line + " 行")).waitFor();
  assert.equal(await right.getByText(/CSV 第 3 行/).count(), 0);
  const original = (await rpc("structured.get", { id: before.id, version: before.version })).structuredAnalyses[0];
  assert.equal(original.rows[0].values.value, "70");
  record(48, "5→10 分钟重分组，表、图、证据同步", "真实 CSV UTC 分桶、用原始样本重算 76.666667，图表及表格同步，0 与空分开，上一版本保持 70");
};
