const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function readingPolish(page, calls) {
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const wide = {width:1440,height:960};
  const narrow = {width:390,height:845};
  await page.setViewportSize(wide);
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const input = page.getByRole("textbox",{name:"消息"});
  const answer = page.locator('article[data-author="assistant"][id^="msg-"]');
  async function ask(text) { await input.fill(text); await input.press("Enter"); }
  async function capture(name) {
    if (!evidence) return;
    fs.mkdirSync(evidence,{recursive:true});
    await page.screenshot({path:path.join(evidence,`${name}.png`),animations:"disabled"});
  }
  await capture("01-start");
  await ask("帮我看看这周的专注时间");
  const report = answer.filter({hasText:"周五专注时间最长"}).last();
  const chart = report.getByRole("figure",{name:"专注时间",exact:true});
  await chart.locator(".plot svg").waitFor();
  await report.getByRole("heading",{name:"周五专注时间最长"}).waitFor();
  await report.locator(".meta time").waitFor();
  const edges = await report.evaluate(article => {
    const b = article.querySelector(".body").getBoundingClientRect();
    const f = article.querySelector("figure").getBoundingClientRect();
    const c = document.querySelector(".composer").getBoundingClientRect();
    return {contentWidth:b.width, figure:f.x-b.x, input:c.x-b.x, page:document.documentElement.scrollWidth, view:innerWidth};
  });
  assert.equal(edges.contentWidth, 736);
  assert(Math.abs(edges.figure)<=1 && Math.abs(edges.input)<=1 && edges.page<=edges.view);
  await capture("02-normal-dialogue");
  await chart.getByRole("button",{name:"查看明细",exact:true}).click();
  const preview = page.locator(".resource-panel[data-figure]");
  await preview.waitFor();
  assert.equal(await page.locator(".layout").getAttribute("data-preview-layout"),"split");
  await capture("03-shared-preview");
  await preview.getByRole("button",{name:"关闭",exact:true}).click();
  await ask("对比这几家供应商的报价和交付");
  const label = "项目报价对照";
  const table = page.getByRole("table",{name:label,exact:true});
  await table.waitFor();
  await table.getByRole("button",{name:"报价（万元）",exact:true}).click();
  await table.getByRole("button",{name:"报价（万元）",exact:true}).click();
  assert.match(await table.getByRole("row").nth(1).innerText(),/西湖运维/);
  await capture("04-table-wide");
  await page.setViewportSize(narrow);
  await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
  const records = page.getByRole("region",{name:label,exact:true});
  await records.waitFor();
  assert.equal(await table.count(), 0, "隐藏的宽表不能重复进入无障碍树");
  assert.match(await records.locator("li").first().locator(".disclosure-trigger").innerText(),/西湖运维/);
  const quotes = records.locator("li").filter({hasText:"滨浦工程"});
  const trigger = quotes.locator(".disclosure-trigger");
  await trigger.press("Enter");
  await quotes.getByText("厂门交货，不含安装服务且保留完整验收条款",{exact:true}).waitFor();
  assert(await trigger.evaluate(element=>element.matches(":focus-visible")));
  assert(await records.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await capture("05-table-compact");
  await quotes.getByRole("button",{name:"选择这条记录",exact:true}).click();
  await page.getByRole("button",{name:"移除界面焦点"}).filter({hasText:"滨浦工程"}).waitFor();
  await ask("核对我选中的报价");
  await answer.getByText("已核对选中的报价。",{exact:true}).waitFor();
  const sent = calls.findLast(entry => entry.method === "chat.send");
  assert.match(JSON.stringify(sent), /滨浦工程.*厂门交货/);
  console.log("PASS 阅读列、预览、长表窄态、表格共用排序、键盘展开、选行追问");

  await page.setViewportSize(wide);
  await ask("给我一份完整的长篇说明");
  const long = answer.filter({hasText:"长回复验收结束。"}).last();
  await long.waitFor();
  const timeline = page.locator(".thread");
  const scroller = await timeline.elementHandle();
  const atBottom = () => page.waitForFunction(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 2, scroller,
    {timeout:3500});
  await atBottom();
  await page.setViewportSize({width:wide.width,height:610});
  await atBottom();
  await page.setViewportSize(narrow);
  await atBottom();
  await page.setViewportSize(wide);
  await atBottom();

  const paragraph = long.locator(".markdown > p").filter({hasText:/^第 8 段。/});
  const handle = await paragraph.elementHandle();
  const atParagraph = () => page.waitForFunction(p => {
    const el = p.closest(".thread");
    return Math.abs(p.getBoundingClientRect().top - el.getBoundingClientRect().top - 8) <= 2;
  }, handle, {timeout:3500});
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await paragraph.evaluate(p => {
    const el = p.closest(".thread");
    el.scrollTop += p.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
  });
  await atParagraph();
  await settled();
  for (const size of [narrow, wide]) {
    await page.setViewportSize(size);
    await atParagraph();
    await settled();
  }
  const superTall = await timeline.evaluate(el => el.scrollHeight + 250);
  await page.setViewportSize({width:wide.width,height:superTall});
  await page.waitForFunction(el => el.scrollTop === 0 && el.scrollHeight <= el.clientHeight,
    scroller, {timeout:3500});
  await settled();
  await page.setViewportSize(wide);
  await atParagraph();
  console.log("PASS 窗口缩放保留最新答复底部、长回复中的阅读位置及临时无滚动条恢复");
}
module.exports = {readingPolish};
