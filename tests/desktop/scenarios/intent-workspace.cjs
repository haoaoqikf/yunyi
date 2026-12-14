const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

async function intentWorkspace(page, holdResponse) {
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
    await page.getByRole("button",{name:"对话记录",exact:true}).click();
    await thread.getByText("同比是和去年同期比较。",{exact:true}).waitFor();
    timings.olderReading = now()-start;
    await page.getByRole("button",{name:"返回现场",exact:true}).click();
    await thread.getByText("环比是和上一个统计周期比较。",{exact:true}).waitFor();
  }
  const pdfScript = path.resolve(__dirname, "../support/seed-resources.py");
  const pdf = execFileSync(process.env.YUNYI_TEST_PYTHON || "python", ["-c",
    "import runpy,sys; sys.stdout.buffer.write(runpy.run_path(sys.argv[1])['pdf_three_pages']())", pdfScript]);
  await page.locator('input[type=file][accept*="csv"]').setInputFiles([
    {name:"销售样本.csv", mimeType:"text/csv", buffer:Buffer.from("地区,销售额,关联材料,材料页码\n华东,120,凭证.pdf,2\n华北,80,凭证.pdf,1\n华东,150,凭证.pdf,2\n")},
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
  await page.getByRole("button",{name:"对话记录",exact:true}).click();
  await thread.getByText("同比是和去年同期比较。",{exact:true}).waitFor();
  late.release();
  await page.getByRole("button",{name:"返回现场",exact:true}).click();
  await page.waitForTimeout(220);
  assert(await analysis.evaluate(el => el.isConnected && !el.closest("[hidden]")));
  assert.equal(await proof.isVisible(),false,"迟到建议不能改变返回后的证据状态");
  console.log("INTENT_TIMINGS "+JSON.stringify(timings));
}
module.exports = {intentWorkspace};
