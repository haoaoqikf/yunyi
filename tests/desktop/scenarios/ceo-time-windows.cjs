const assert = require("node:assert/strict");

exports.reviewTimeWindows = async function reviewTimeWindows(page, { upload, tasks, summary, record, rpc, ask, deliveryId }) {
  const delivery = (await rpc("structured.get", {id: deliveryId})).structuredAnalyses[0];
  await upload("时间采样记录.csv", [
    "采样时间,利用率（%）",
    "2026-12-06T08:07:00+08:00,90",
    "2026-12-06T00:12:00Z,",
    "2026-12-06T08:02:00+08:00,60",
    "2026-12-06T00:11:00Z,0",
    "2026-12-06T00:04:00Z,80",
  ].join("\n"), "打开本地利用率采样 CSV。");
  await summary.getByText(/原始视图/).waitFor();
  const sampleSnapshot = (await rpc("timeline")).structuredAnalyses[0];
  assert.notEqual(sampleSnapshot.id, deliveryId);
  await tasks.getByRole("table", {name:"分析结果", exact:true})
    .getByRole("row", {name:/2026-12-06T08:07:00\+08:00/}).getByRole("cell", {name:"90", exact:true}).waitFor();
  assert.equal(sampleSnapshot.version, 1);
  record(47, "算力采样新查询有独立工作台与实际时标", "从独立本地采样 CSV 打开新任务，第 1 版显示原始带时区时间与对应的 90，不用文字模拟采样时点");
  const objective = page.locator(".workspace-objective");
  assert.equal(await objective.getByRole("button").innerText(), "CSV 工作台");
  const disclosure = objective.getByRole("button");
  async function checkTimeScope(version, minutes) {
    await disclosure.press("Enter");
    await page.locator(".workspace-objective-detail").getByText("打开本地利用率采样 CSV。", { exact: true }).waitFor();
    await page.locator(".workspace-objective-detail").getByText(`第 ${version} 版`, { exact: true }).waitFor();
    await page.locator(".workspace-objective-detail").getByText("记录时间范围（UTC）", { exact: true }).waitFor();
    const times = page.locator(".workspace-objective-detail time");
    assert.deepEqual(await times.evaluateAll(items => items.map(time => time.dateTime)),
      ["2026-12-06T00:02:00Z", "2026-12-06T00:12:00Z"]);
    assert.deepEqual(await times.allTextContents(), ["2026-12-06 00:02:00", "2026-12-06 00:12:00"]);
    await page.locator(".workspace-objective-detail").getByText(`采样时间 · 每 ${minutes} 分钟分组`, { exact: false }).waitFor();
    await disclosure.press("Enter");
  }
  const csv = tasks.locator(".structured-csv-controls");
  await csv.locator(".disclosure-trigger").click();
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
      await chart.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
      await chart.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).click();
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
  await checkTimeScope(before.version, 5);
  const fiveMinute = await chartReadout();
  assert.equal(await fiveMinute.getByRole("row").count(), 4);
  await summary.getByText(/每 5 分钟.*计算「利用率（%）」平均值/).waitFor();
  assert.equal(await match(fiveMinute, "00:00Z").getByRole("cell").last().innerText(), "70");
  assert.equal(await match(fiveMinute, "00:10Z").getByRole("cell").last().innerText(), "0");
  record(41, "生产界面显示算力采样走势与计算口径", "真实工作台用采样 CSV 绘出 3 个 UTC 窗口柱，值与真实读数表相同，显示每 5 分钟及利用率百分比口径");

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
  await checkTimeScope(after.version, 10);
  record(12, "任务标题展开显示原问题、版本和实际记录时间",
    "无时间列的交付表不显示范围；采样记录以 UTC 显示原始 00:02 至 00:12，切换 5/10 分钟仅改变口径");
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

  const history = page.getByRole("region", {name:"历史记录", exact:true});
  async function resume(filename) {
    await ask("打开历史");
    await history.getByRole("searchbox", {name:"搜索历史", exact:true}).fill(filename);
    await history.getByRole("button", {name:"查看详情：" + filename, exact:true}).click();
    await history.getByRole("button", {name:"继续此分析", exact:true}).click();
  }
  await resume("今日交付.csv");
  await summary.getByText(/合计：920/).waitFor();
  const backToDelivery = (await rpc("structured.get", {id: deliveryId})).structuredAnalyses[0];
  assert.deepEqual({version:backToDelivery.version,summary:backToDelivery.summary},
    {version:delivery.version,summary:delivery.summary});
  await resume("时间采样记录.csv");
  await summary.getByText(/每 10 分钟 · 2 个窗口/).waitFor();
  assert.equal((await recent()).id, sampleSnapshot.id);
  await match(results, "00:00Z").getByRole("cell", {name:"76.666667", exact:true}).waitFor();
  record(80, "两个独立工作台可交替继续，互不串改", "从历史切回交付仍为原版 920；再切回算力保留原 10 分钟口径和相同任务 ID");
};

exports.reviewCurrencyUnits = async function reviewCurrencyUnits(page, { upload, tasks, summary, record, rpc }) {
  await upload("预算口径.csv",
    "项目,预算（元）,扣减（万元）,上限（万元）\n甲,180000,0,18\n乙,20000,0.5,2\n", "打开预算口径 CSV。");
  await summary.getByText(/原始视图/).waitFor();
  const controls = tasks.locator(".structured-csv-controls");
  await controls.locator(".disclosure-trigger").click();
  await controls.getByLabel("汇总数值列").selectOption("预算（元）");
  await controls.getByLabel("按列分组").selectOption("项目");
  await controls.getByLabel("逐行减去").selectOption("扣减（万元）");
  await controls.getByLabel("对照列").selectOption("上限（万元）");
  const apply = controls.getByRole("button", { name: "应用", exact: true });
  await apply.click();
  await summary.getByText(/合计：195000.*上限（元）合计：200000.*97.5%/).waitFor();
  const before = (await rpc("timeline")).structuredAnalyses[0];

  await controls.getByLabel("显示金额单位", { exact: true }).selectOption("万元");
  await apply.click();
  await summary.getByText(/合计：19.5.*上限（万元）合计：20.*97.5%/).waitFor();
  const table = tasks.getByRole("table", { name: "分析结果", exact: true });
  await table.getByRole("columnheader", { name: "预算（万元） − 扣减（万元）", exact: true }).waitFor();
  const row = table.getByRole("row", { name: /甲/ });
  assert.equal(await row.getByRole("cell").first().innerText(), "18");
  assert.equal(await table.getByRole("row", { name: /乙/ }).getByRole("cell").first().innerText(), "1.5");
  const chart = tasks.getByRole("figure", { name: "分组汇总", exact: true });
  await chart.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await chart.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).click();
  const readout = chart.getByRole("table", { name: "图表数据", exact: true });
  await readout.getByRole("columnheader", { name: /汇总.*万元/ }).waitFor();
  await readout.getByRole("columnheader", { name: /对照.*万元/ }).waitFor();
  assert.deepEqual(await readout.getByRole("row", { name: /乙/ }).getByRole("cell").allInnerTexts(), ["乙", "1.5", "2"]);

  await row.getByRole("button", { name: "核对", exact: true }).click();
  const detail = page.getByRole("complementary", { name: "分析依据", exact: true });
  await detail.locator("[data-slot=disclosure]").filter({ hasText: "CSV 第 2 行" }).locator(".disclosure-trigger").click();
  await detail.getByText(/预算（元）：180000/).waitFor();
  const after = (await rpc("timeline")).structuredAnalyses[0];
  assert.equal(before.id, after.id);
  assert.equal(after.version, before.version + 1);
  assert.equal(before.evidence[0].resource.id, after.evidence[0].resource.id);
  record(54, "元与万元统一换算，原件口径不变", "混用两种显式单位的真实 CSV 按汇总单位统一，图、表及摘要同步；原始 180000 元保留，比值不因显示单位改变");
};
