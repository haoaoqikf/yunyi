const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

exports.reportRegions = async (page, data) => {
  const advance = step => fs.writeFileSync(path.join(data,`batch-focus-${step}`), "");
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1440,height:900});
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const reading = page.getByRole("region",{name:"当前回答",exact:true});
  await editor.fill("全页区域流式：不联网。用虚构材料做设备分析，分别画三张柱状图。Q1 / Q2：装配量 12 / 18 件，缺陷数 7 / 5 件，抽检量 18 / 25 件。重点是装配量，保留质量观测和后续分析。");
  await editor.press("Enter");
  const batch = reading.locator("article[data-author=assistant]").filter({hasText:"离线设备验收：装配量增加。"});
  const evidence = batch.locator('[data-answer-region="evidence"][data-answer-region-mode="focus"]');
  const heading = batch.locator('[data-answer-region="judgment"]');
  const analysis = batch.locator('[data-answer-region="analysis"]');
  const slots = evidence.locator("[data-chart-slot]");
  const first = slots.filter({has:page.locator(".panel-chart")}).first();
  await heading.getByText("离线设备验收：装配量增加。",{exact:true}).waitFor({timeout:7500});
  await analysis.getByText("把良率与独立抽检结果分开核对。",{exact:true}).waitFor();
  assert.deepEqual(await slots.evaluateAll(nodes=>nodes.map(node=>node.dataset.chartSlot)),["装配量","缺陷数","抽检量"]);
  assert.equal(await evidence.locator(".panel-chart").count(),0);
  advance("finish-first-object");
  const opened = first.locator(".panel-chart");
  await opened.waitFor({timeout:7500});
  assert.equal(await evidence.locator(".panel-chart").count(),1);
  const chart = await opened.elementHandle();
  const primary = await evidence.locator('[data-answer-region-group="primary"]').elementHandle();
  const planned = await slots.elementHandles();
  await opened.getByRole("button",{name:"图表选项",exact:true}).press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  await opened.getByRole("table").getByText("18",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:640});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const position = await opened.evaluate(el=>{
    const scroll=el.closest(".thread");
    scroll.scrollTop += el.getBoundingClientRect().top-110;
    scroll.dispatchEvent(new Event("scroll"));
    return {top:scroll.scrollTop,y:el.getBoundingClientRect().top,remaining:scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight};
  });
  assert(position.top > 20 && position.remaining >= 60,"probe must be genuinely scrolled away from auto-follow");
  const start = position.y;
  advance("send-later-objects");
  await evidence.locator(".panel-chart").nth(2).waitFor({timeout:7500});
  assert.equal(await batch.getAttribute("data-status"),"生成中");
  assert(Math.abs(await opened.evaluate(el=>el.getBoundingClientRect().top)-start) < 2,"stream must not jump away from the plot being read");
  advance("finish-tool");
  await batch.locator('xpath=self::article[@data-status="完成"]').waitFor({timeout:10000});
  for(const [width,height] of [[1440,900],[1024,640],[445,475],[1440,900]]){
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const geometry = await evidence.evaluate(el=>{
      const r = node=>node.getBoundingClientRect();
      const a=el.querySelector('[data-answer-region-group="primary"]');
      const b=el.querySelector('[data-answer-region-group="support"]');
      const c=el.querySelector('[data-answer-region-group="later"]');
      return {primary:r(a).toJSON(),support:r(b).toJSON(),later:r(c).toJSON(),overflow:el.scrollWidth>el.clientWidth+1,
        group:a.contains(el.querySelector('[data-composition-reading]')) && a.contains(el.querySelector('[data-chart-slot="装配量"]'))};
    });
    assert(geometry.group && !geometry.overflow);
    assert(width===1440 ? geometry.support.left >= geometry.primary.right-2 : geometry.support.top >= geometry.primary.bottom-2);
    assert(geometry.later.top >= geometry.support.bottom-2);
    assert(await chart.evaluate(el=>el.isConnected) && await primary.evaluate(el=>el.isConnected));
    for(const slot of planned) assert(await slot.evaluate(el=>el.isConnected));
    await opened.getByRole("table").getByText("18",{exact:true}).waitFor();
  }
  await editor.fill("区域长标签回归：展现同组两张横向柱状图，离线验收。");
  await editor.press("Enter");
  const dense = reading.locator('article[data-status="完成"] [data-answer-region="evidence"][data-answer-region-mode="comparison"]');
  await dense.getByRole("figure",{name:"简短分区对比",exact:true}).waitFor();
  const long = dense.locator('[data-chart-slot="超长收入渠道名称"][data-long-bar-labels]');
  const compact = dense.locator('[data-chart-slot="简短分区对比"]');
  const [a,b]=await Promise.all([long.boundingBox(),compact.boundingBox()]);
  assert(a && b && b.y >= a.y+a.height-2,"even wide windows must reserve a full row for long category labels");
  await long.getByRole("button",{name:"图表选项",exact:true}).press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  await long.getByRole("table").getByText("华东地区线上零售渠道及多层级合作伙伴",{exact:true}).waitFor();
  console.log("PASS report region plan streams before figures, retains tab/read position and exact values, and remains grouped at 1440/1024/445");
};
