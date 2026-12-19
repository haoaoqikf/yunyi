const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

async function intentWorkspace(page, holdResponse, calls) {
  const baseline = process.env.YUNYI_INTENT_BASELINE === "1";
  const evidence = process.env.YUNYI_INTENT_EVIDENCE;
  const timings = {};
  const now = () => Number(process.hrtime.bigint() / 1000000n);
  const named = label => page.getByRole("textbox", {name:label, exact:true});
  const editor = named("消息");
  const thread = page.locator(".thread");
  const analyses = page.getByRole("region", {name:"数据分析工作空间"});
  const sent = question => async () => {
    await editor.fill(question);
    await editor.press("Enter");
  };
  async function capture(name) {
    if (!evidence) return;
    mkdirSync(evidence, {recursive:true});
    await page.screenshot({path:path.join(evidence, name+".png"), animations:"disabled"});
  }
  await page.setViewportSize({width:1320,height:900});
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const first = holdResponse(req => req.method === "chat.send" && req.params.text === "同比是什么意思？");
  await editor.fill("同比是什么意思？");
  let start = now();
  await editor.press("Enter");
  await thread.getByText("同比是和去年同期比较。",{exact:true}).waitFor();
  timings.firstText = now()-start;
  await first.arrived;
  first.release();
  await sent("那环比呢？")();
  await thread.getByText("环比是和上一个统计周期比较。",{exact:true}).waitFor();
  if (!baseline) {
    assert.equal(await thread.getByText("同比是和去年同期比较。",{exact:true}).count(), 0);
    await capture("01-reading");
    start = now();
    { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
    await thread.getByText("同比是和去年同期比较。",{exact:true}).waitFor();
    timings.olderReading = now()-start;
    await page.getByRole("button",{name:"返回现场",exact:true}).click();
    await thread.getByText("环比是和上一个统计周期比较。",{exact:true}).waitFor();
  }
  const pdfScript = path.resolve(__dirname, "../support/seed-resources.py");
  const pdf = execFileSync(process.env.YUNYI_TEST_PYTHON || "python", ["-c",
    "import runpy,sys; sys.stdout.buffer.write(runpy.run_path(sys.argv[1])['pdf_three_pages']())", pdfScript]);
  await page.locator('input[type=file][accept*="csv"]').setInputFiles([
    {name:"销售样本.csv", mimeType:"text/csv", buffer:Buffer.from("\n地区,销售额,关联材料,材料页码,月份\n华东,120,凭证.pdf,2,2026-09\n\n华北,80,凭证.pdf,1,2026-07\n华东,150,凭证.pdf,2,2026-12\n")},
    {name:"凭证.pdf", mimeType:"application/pdf", buffer:pdf},
  ]);
  await page.getByRole("button",{name:"移除 销售样本.csv"}).waitFor();
  await editor.fill("分析这份销售数据");
  start = now();
  await editor.press("Enter");
  await analyses.getByText(/销售样本.csv.*3 \/ 3 行/).first().waitFor();
  timings.analysisReady = now()-start;
  const analysis = await analyses.elementHandle();
  // Compare the identical deterministic edit, then cover the new abbreviated intent separately.
  start = now();
  await sent("筛选 地区=华东")();
  await analyses.getByText(/销售样本.csv.*2 \/ 3 行/).first().waitFor();
  timings.filterReady = now()-start;
  if (baseline) {
    await analyses.getByRole("button",{name:"查看原始依据"}).click();
    await analyses.getByRole("region",{name:"分析依据",exact:true}).waitFor();
    console.log("INTENT_TIMINGS "+JSON.stringify(timings));
    return;
  }
  await sent("仅展示华北")();
  await analyses.getByText(/销售样本.csv.*1 \/ 3 行.*华北/).first().waitFor();
  await sent("只保留华东")();
  await analyses.getByText(/销售样本.csv.*2 \/ 3 行.*华东/).first().waitFor();
  const filters = analyses.locator(".structured-csv-controls");
  await filters.getByRole("button",{name:/筛选与汇总/}).click();
  const filterColumn = filters.getByRole("combobox",{name:"筛选列",exact:true});
  const filterValue = filters.getByRole("textbox",{name:"等于",exact:true});
  assert.equal(await filterValue.inputValue(),"华东");
  await filterColumn.selectOption("月份");
  assert.equal(await filterValue.inputValue(),"");
  await filterValue.fill("2026-09");
  await capture("07-csv-filter-draft");
  await filters.getByRole("button",{name:"放弃未应用修改",exact:true}).click();
  assert.equal(await filterColumn.inputValue(),"地区");
  assert.equal(await filterValue.inputValue(),"华东");
  assert.equal(await filters.getByRole("button",{name:"应用",exact:true}).isEnabled(), false);
  assert.equal(await analyses.getByText(/销售样本.csv.*2 \/ 3 行.*华东/).first().isVisible(),true);
  await filters.getByRole("button",{name:/筛选与汇总/}).click();
  const latest = "口径要用同样的区间，不能把单月和季度放在一起。";
  start = now();
  await sent("顺便解释一下为什么统计周期要一致？")();
  await analyses.getByRole("region",{name:"当前追问"}).getByText(latest,{exact:true}).waitFor();
  timings.inlineText = now()-start;
  await capture("02-csv-and-explanation");
  const evidenceIntent = "这条数是从哪儿来的，我想核一下出处。";
  start = now();
  await sent(evidenceIntent)();
  const proof = analyses.getByRole("region",{name:"分析依据",exact:true});
  await proof.waitFor();
  timings.evidenceViaModel = now()-start;
  const material = proof.getByRole("button",{name:/凭证.pdf.*第 2 页/}).first();
  start = now();
  await material.click();
  await material.locator("..").getByRole("button",{name:"打开对应原件",exact:true}).click();
  const reader = page.getByRole("complementary",{name:"凭证.pdf 资源面板",exact:true});
  await reader.getByText("2 / 3",{exact:true}).waitFor();
  timings.pdfReady = now()-start;
  await capture("03-pdf");
  await editor.fill("留着继续核对的草稿");
  await reader.getByRole("button",{name:"收起",exact:true}).click();
  assert.equal(await editor.inputValue(),"留着继续核对的草稿");
  assert(await analysis.evaluate(el => el.isConnected && !el.closest("[hidden]")));
  await capture("04-csv-with-evidence");
  await analyses.getByRole("button",{name:"收起原始依据"}).click();
  const lateText = "把这条结果的来处交给我核对。";
  const late = holdResponse(req => req.method === "chat.send" && req.params.text === lateText);
  await sent(lateText)();
  const result = await late.arrived;
  assert.equal(result.result.workspace_view, "sources");
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await thread.getByText("同比是和去年同期比较。",{exact:true}).waitFor();
  late.release();
  await page.getByRole("button",{name:"返回现场",exact:true}).click();
  await page.waitForTimeout(220);
  assert(await analysis.evaluate(el => el.isConnected && !el.closest("[hidden]")));
  assert.equal(await proof.isVisible(),false,"迟到建议不能改变返回后的证据状态");
  assert.equal(await thread.locator('[data-author="user"]').count(),0);
  const before = calls.filter(call=>call.method === "chat.send").length;
  start = now();
  await sent("打开这个表格")();
  const tableView = page.getByRole("complementary",{name:"销售样本.csv 资源面板",exact:true});
  const table = tableView.getByRole("table",{name:"数据",exact:true});
  await table.getByText("2026-12",{exact:true}).waitFor();
  timings.tableOpen = now()-start;
  assert.equal(await table.getByRole("row").count(),4);
  assert.equal(calls.filter(call=>call.method==="chat.send").length,before,"打开表格不请求模型");
  assert(calls.some(call=>call.method==="workspace.open_content"));
  const readerElement = await table.elementHandle();
  start = now();
  await sent("只看最近三个月")();
  await tableView.getByLabel("日期筛选").getByText(/2026-10 至 2026-12/).waitFor();
  timings.tableFilter = now()-start;
  assert.equal(await table.getByRole("row").count(),2);
  assert(await readerElement.evaluate(el=>el.isConnected),"筛选不重新挂载表格");
  assert.equal(calls.filter(call=>call.method==="chat.send").length,before);
  await capture("05-table-filter");
  await sent("解释这张表里当前月份的数据")();
  await tableView.getByRole("region",{name:"表格分析"}).getByText("十二月的原表金额为 150。").waitFor();
  assert(await readerElement.evaluate(el=>el.isConnected),"同一张表的解释不重挂表格");
  assert.equal(calls.findLast(call=>call.method==="chat.send").params.table_context.months,3);
  await capture("06-table-with-analysis");
  if (!baseline) {
    const tableFollow = tableView.getByRole("region",{name:"表格分析"});
    await sent("解释这张表里各月原始数据的统计口径")();
    const partialTable = tableFollow.getByText("原表中有三条数据已经核对。", {exact:true});
    await partialTable.waitFor();
    const recoverTable = tableFollow.getByRole("button",{name:"重试当前追问"});
    await recoverTable.waitFor({timeout:5000}).catch(() => assert.fail("CSV 原表里的中断结果必须能在原处重试"));
    assert(await partialTable.isVisible());
    await recoverTable.focus();
    await recoverTable.press("Enter");
    await tableFollow.getByText("已完成原表核对。", {exact:true}).waitFor();
    assert.equal(await partialTable.count(),0);
    assert(await readerElement.evaluate(el=>el.isConnected));
    await tableView.getByLabel("日期筛选").getByText(/2026-10 至 2026-12/).waitFor();
  }
  await sent("护城河是什么意思？")();
  await thread.getByText("护城河是企业抵抗竞争的能力。").waitFor();
  assert.equal(await tableView.isVisible(),false);
  await page.getByRole("button",{name:"继续查看",exact:true}).click();
  await tableView.getByLabel("日期筛选").getByText(/2026-10 至 2026-12/).waitFor();
  assert(await readerElement.evaluate(el=>el.isConnected),"返回应恢复同一预览");
  await tableView.getByRole("button",{name:"收起",exact:true}).click();
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await thread.getByText("打开这个表格",{exact:true}).waitFor();
  assert.equal(await thread.getByText("只看最近三个月",{exact:true}).count(),1);
  assert.equal(await thread.locator(".command-status").count(),0);
  console.log("INTENT_TIMINGS "+JSON.stringify(timings));
}
module.exports = {intentWorkspace};
