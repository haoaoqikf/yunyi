const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

async function intentComposition(page, holdResponse) {
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const wide = {width:1440,height:900};
  const narrow = {width:430,height:844};
  await page.setViewportSize(wide);
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const stage = page.getByRole("region",{name:"数据分析工作空间"});
  const ask = async text => { await editor.fill(text); await editor.press("Enter"); };
  async function capture(name) {
    const directory = process.env.YUNYI_INTENT_COMPOSITION_EVIDENCE;
    if (!directory) return;
    mkdirSync(directory,{recursive:true});
    await page.screenshot({path:path.join(directory,name+".png"),animations:"disabled"});
  }
  await page.locator('input[type=file][accept*="csv"]').setInputFiles({
    name:"地区销售.csv", mimeType:"text/csv",
    buffer:Buffer.from("地区,销售额（元）\n华东,120\n华北,80\n华东,150\n华中,95\n"),
  });
  await page.getByRole("button",{name:"移除 地区销售.csv"}).waitFor();
  await ask("分析这份 CSV");
  await stage.getByText(/地区销售.csv.*4 \/ 4 行/).first().waitFor();
  await ask("按地区分组，汇总「销售额（元）」");
  const blocks = stage.locator(".result-blocks");
  const grid = blocks.locator(".result-block-grid");
  const plot = stage.locator('[data-result-block="visual"]');
  const table = stage.locator('[data-result-block="table"]').getByRole("table");
  await plot.locator("svg, canvas").first().waitFor();
  await table.waitFor();
  const chart = await plot.locator("svg, canvas").first().elementHandle();
  const tableNode = await table.elementHandle();
  const columns = async n => page.waitForFunction(({node,n}) =>
    getComputedStyle(node).gridTemplateColumns.split(" ").filter(Boolean).length === n,
    {node:await grid.elementHandle(), n});
  const time = () => Number(process.hrtime.bigint()/1_000_000n);
  const timings = {};
  const compare = page.getByRole("button",{name:"并排对照",exact:true});
  const flow = page.getByRole("button",{name:"上下阅读",exact:true});
  const manual = [];
  for (let i=0;i<8;i++) {
    const start = time();
    await (i % 2 === 0 ? compare : flow).click();
    await columns(i % 2 === 0 ? 2 : 1);
    manual.push(time()-start);
  }
  const text = "图和明细左右放，我想一起核对。";
  const slow = process.env.YUNYI_STAGE2_SLOW_TIMELINE === "1";
  const gate = holdResponse(req => req.method === "chat.send" && req.params.text === text, {holdEvents:slow});
  let start = time();
  await ask(text);
  const reply = await gate.arrived;
  assert.equal(reply.result.workspace_view,"compare_results");
  assert.equal(reply.result.workspace_scope.version,2);
  const approved = time();
  const heavyTimeline = slow ? holdResponse(req => req.method === "timeline") : null;
  const unblock = heavyTimeline && setTimeout(() => heavyTimeline.release(), 350);
  gate.release();
  await columns(2);
  if (unblock) {
    clearTimeout(unblock);
    heavyTimeline.release();
  }
  if (slow && process.env.YUNYI_STAGE2_BASELINE !== "1")
    assert(time() - approved < 350, "工作台重排不应等慢速时间线");
  timings.semanticCompare = time()-start;
  timings.fromApprovedToLayout = time()-approved;
  timings.manual = manual;
  await capture("01-wide-compare");
  await page.setViewportSize(narrow);
  await columns(1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),narrow.width);
  assert.equal(await blocks.getAttribute("data-result-arrangement"),"compare",
    "空间不够只变化排版，不覆盖用户的并排意图");
  await capture("02-narrow-flow");
  await page.setViewportSize(wide);
  await columns(2);
  assert.deepEqual(await chart.evaluate(el=>el.isConnected && !el.closest("[hidden]")),true);
  assert.equal(await tableNode.evaluate(el=>el.isConnected),true);
  start = time();
  await ask("不要左右排，恢复从上到下阅读。");
  await columns(1);
  timings.semanticFlow = time()-start;
  assert.equal(await blocks.getAttribute("data-result-arrangement"),"flow");
  assert.equal(await chart.evaluate(el=>el.isConnected),true);
  assert.equal(await tableNode.evaluate(el=>el.isConnected),true);
  assert.match(await stage.getAttribute("data-task-version"),/^2$/);
  await capture("03-wide-flow");
  if (process.env.YUNYI_STAGE2_BASELINE !== "1") {
    const staleText = "再换回两栏对照。";
    const stale = holdResponse(req => req.method === "chat.send" && req.params.text === staleText);
    await ask(staleText);
    const late = await stale.arrived;
    assert.equal(late.result.workspace_view,"compare_results");
    late.result.workspace_scope.version = 1; // stale authenticated version in transit
    stale.release();
    await page.waitForTimeout(200);
    assert.equal(await blocks.getAttribute("data-result-arrangement"),"flow");
    assert.equal(await chart.evaluate(el=>el.isConnected),true);
  }
  console.log("COMPOSITION_TIMINGS "+JSON.stringify(timings));
}
module.exports = {intentComposition};
