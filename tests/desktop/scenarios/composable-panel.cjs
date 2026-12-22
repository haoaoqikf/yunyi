const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

exports.composablePanel = async (page,data) => {
  const advance = phase => fs.writeFileSync(path.join(data, `composition-${phase}`), "");
  const frame = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1440,height:900});
  await editor.fill("交互组合流式验收：不联网。比较本金10万元按8%和10%复利的增长曲线，用滑块调整投资年限。");
  await editor.press("Enter");
  const reply = page.locator('article[data-author="assistant"]').filter({hasText:"相同本金下，年限越长，差距越大。"});
  const section = reply.locator("[data-panel-composition]");
  const row = section.locator('[data-panel-share="8"]');
  const chart = section.getByRole("figure",{name:"比较两条曲线",exact:true});
  const slider = section.getByRole("slider",{name:"投资年限",exact:true});
  const sidebar = section.locator('[data-panel-surface="light"]');
  const delta = sidebar.locator(".panel-metric-value");
  const expected = new Intl.NumberFormat("zh-CN",{maximumFractionDigits:2})
    .format(100000*(1.10**49-1.08**49));
  await chart.waitFor({timeout:7500});
  assert.equal(await slider.count(),0,"must not show an unfinished control");
  const chartHandle = await chart.elementHandle();
  const chartWidth = (await chart.boundingBox()).width;
  advance("slider");
  await slider.waitFor({timeout:7500});
  const sliderHandle = await slider.elementHandle();
  assert.equal(await slider.getAttribute("aria-valuenow"),"50");
  await slider.press("ArrowLeft");
  assert.equal(await slider.getAttribute("aria-valuenow"),"49");
  assert.equal(await delta.count(),0);
  assert(Math.abs((await chart.boundingBox()).width-chartWidth)<2,"the empty second track must not stretch the plot");
  advance("fill");
  await delta.waitFor({timeout:7500});
  assert.equal((await delta.textContent()).trim(),expected);
  assert.equal(await reply.getAttribute("data-status"),"生成中");
  assert(await sliderHandle.evaluate(el=>el.isConnected && el === document.activeElement));
  advance("finish");
  await reply.locator('xpath=self::article[@data-status="完成"]').waitFor({timeout:7500});
  assert(await sliderHandle.evaluate(el=>el.isConnected && el === document.activeElement));
  await chart.getByRole("button",{name:"图表选项",exact:true}).press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  const table = chart.getByRole("table");
  await table.waitFor();
  const headings = await table.locator("thead th").allTextContents();
  const yearColumn = headings.findIndex(label => label.includes("年限"));
  assert(yearColumn >= 0, "show the explicit year column");
  const rows = await table.locator("tbody tr").evaluateAll(nodes=>
    nodes.map(row=>Array.from(row.cells,cell=>cell.textContent.trim())));
  const years = rows.map(row=>parseInt(row[yearColumn],10));
  assert.equal(Math.max(...years),49,"chart and metric must use the same current horizon");
  const lastValues = rows.filter((_,index)=>years[index]===49).map(row=>Number(row.at(-1).replaceAll(",","")));
  for (const factor of [1.08,1.10])
    assert(lastValues.some(value=>Math.abs(value-100000*factor**49)<.011), "each end value must be from the same horizon");
  assert.equal(await section.getByRole("slider").count(),1,"dynamic plot must not add a second horizon slider");
  for(const [width,height] of [[1440,900],[1024,640],[445,475],[1440,900]]){
    await page.setViewportSize({width,height});
    await frame();
    const [a,b] = await Promise.all([chart.boundingBox(),sidebar.boundingBox()]);
    assert(a && b);
    if(width===1440) assert(b.x>=a.x+a.width-2 && b.y<a.y+a.height);
    else if(width===445) assert(b.y>=a.y+a.height-2);
    assert(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(await chartHandle.evaluate(el=>el.isConnected) && await sliderHandle.evaluate(el=>el.isConnected));
    assert.equal(await slider.getAttribute("aria-valuenow"),"49");
    assert(await table.isVisible());
  }
  console.log("PASS composable panel: pending geometry, bound slider and metric, keyboard state across settlement, no stale final chart point, wide/narrow disclosure");
};
