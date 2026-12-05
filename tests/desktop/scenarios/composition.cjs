const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function composition(page) {
  page.setDefaultTimeout(10000);
  await page.setViewportSize({width:1440,height:1040});
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const input = page.getByRole("textbox", {name:"消息"});
  await input.fill("逐步说明门店经营复盘，再给可调的收入敏感性试算。");
  await input.press("Enter");

  const reply = page.locator("article[data-author=assistant][id^='msg-']").last();
  const overview = reply.getByRole("region", {name:"门店经营复盘"});
  const experiment = reply.getByRole("region", {name:"收入敏感性试算"});
  await reply.getByText("这里只演示净增变化，不作为预测。",{exact:true}).waitFor();
  const revenue = overview.getByRole("figure",{name:"营业额走势"});
  const orders = overview.getByRole("figure",{name:"订单数量"});
  const mix = overview.getByRole("figure",{name:"四月渠道构成"});
  const table = overview.getByRole("table",{name:"渠道明细"});
  const diagram = overview.getByRole("figure",{name:"复盘流程"});
  const slider = experiment.getByRole("slider",{name:"每月净增"});
  await revenue.locator(".common-chart svg[role=img]").waitFor();
  await orders.locator(".common-chart svg[role=img]").waitFor();
  await mix.locator(".common-chart svg[role=img]").waitFor();
  await slider.waitFor();
  await table.waitFor();
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const shot = async (locator, name) => {
    if (!evidence) return;
    fs.mkdirSync(evidence,{recursive:true});
    await locator.screenshot({path:path.join(evidence,name+".png"),animations:"disabled"});
  };
  await shot(overview.getByRole("region",{name:"规模和需求"}),"01-双图");
  await shot(overview.getByRole("region",{name:"四月收入来源"}),"02-图表和数据表");
  await shot(experiment,"03-参数和图表");

  await diagram.locator(".diagram-viewport").getByText("核对口径",{exact:true}).waitFor();
  const blocks = await reply.locator(".body, section.panel").evaluateAll(items =>
    items.map(el => el.getAttribute("aria-label") || el.textContent.trim()));
  assert.match(blocks.join("|"), /四月营业额达.*\|门店经营复盘\|接下来只改变每月净增.*\|收入敏感性试算\|这里只演示净增变化/);
  const box = locator => locator.boundingBox().then(rect => (assert(rect), rect));
  async function sideBySide(a,b,min=288) {
    const l=await box(a), r=await box(b);
    assert(l.width>=min && r.width>=min && l.x+l.width < r.x && Math.abs(r.y-l.y)<=1, JSON.stringify({l,r}));
  }
  async function stacked(a,b) {
    const top=await box(a), bottom=await box(b);
    assert(Math.abs(top.x-bottom.x)<=1 && bottom.y>top.y+top.height, JSON.stringify({top,bottom}));
  }
  await sideBySide(revenue,orders);
  const tableBlock = overview.locator(".panel-table").filter({has:page.getByRole("table",{name:"渠道明细"})});
  await sideBySide(mix,tableBlock);
  await mix.getByText("自营", {exact:true}).waitFor(); // 配色必须能对应到可见的分类
  const regions = await overview.locator(".panel-grid").evaluateAll(grids =>
    grids.map(grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length));
  assert.deepEqual(regions,[3,2],"数值仍按三列，图表与数据表实际占满两列");
  assert(Math.abs((await box(revenue)).width-(await box(orders)).width)<=1,"并列对照共用相同宽度");
  const setting = experiment.getByRole("region",{name:"试算参数"});
  assert((await box(slider)).y-(await box(setting)).y<86,"控件紧跟参数标题");
  assert.equal(await overview.getByRole("button",{name:"在右侧打开"}).count(),1);
  assert.equal(await overview.getByRole("button",{name:"查看明细"}).count(),0);

  await table.getByRole("button",{name:"金额（万元）"}).click();
  assert.match(await table.getByRole("row").nth(1).innerText(), /其他/);
  await table.getByRole("row").nth(1).press("Enter");
  await overview.getByText(/已选：其他/).waitFor();
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuetext"),"6 万元");
  const predicted = experiment.getByRole("figure",{name:"接下来六个月的新增收入"});
  await predicted.getByLabel("图表选项",{exact:true}).click();
  await predicted.getByRole("button",{name:"数据",exact:true}).click();
  await predicted.getByRole("table").getByRole("row").last().getByText("36",{exact:true}).waitFor();

  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await stacked(revenue,orders);
  await stacked(mix,tableBlock);
  await stacked(setting,predicted);
  assert.equal(await slider.getAttribute("aria-valuetext"),"6 万元");
  assert(await page.evaluate(() => document.documentElement.clientWidth === document.documentElement.scrollWidth));
  await shot(overview.getByRole("region",{name:"四月收入来源"}),"04-窄窗深色");

  await page.setViewportSize({width:1060,height:850});
  const trigger = experiment.getByRole("button",{name:"在右侧打开"});
  await trigger.click();
  const pane = page.getByRole("complementary",{name:"收入敏感性试算 面板"});
  const sideSlider = pane.getByRole("slider",{name:"每月净增"});
  await sideSlider.waitFor();
  assert.equal(await sideSlider.getAttribute("aria-valuetext"),"6 万元");
  assert.equal(await predicted.count(),0,"同一组内容不能两边一起画");
  await sideSlider.press("ArrowRight");
  await pane.getByRole("button",{name:"关闭",exact:true}).click();
  await slider.waitFor();
  assert.equal(await slider.getAttribute("aria-valuetext"),"7 万元");
  assert(await trigger.evaluate(el => el === document.activeElement));
  console.log("PASS 组合图表：正文顺序、指标、双图、图表+表格、流程图、参数联动、分栏/窄窗及焦点");
}

module.exports = { composition };
