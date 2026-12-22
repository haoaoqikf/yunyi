const assert = require("node:assert/strict");

async function run({page, ask, verify, shot, lastRequest}) {
  const section = (reply, name) => reply.getByRole("region",{name,exact:true});
  const figure = (reply, name) => reply.getByRole("figure",{name,exact:true});
  const slider = (reply, name) => reply.getByRole("slider",{name,exact:true});
  async function readChart(chart) {
    const table = chart.getByRole("table",{name:"图表数据",exact:true});
    if (!await table.isVisible()) {
      await chart.getByLabel("图表选项",{exact:true}).click();
      await chart.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    }
    await table.waitFor();
    return table;
  }
  async function finalValue(table, value) {
    await table.getByRole("row").last().getByRole("cell",{name:String(value),exact:true}).waitFor();
  }
  async function follow(panel, askText, needle, selection) {
    const title = await panel.getAttribute("aria-label");
    await page.getByRole("button",{name:"移除界面焦点"}).filter({hasText:"界面：" + title}).waitFor();
    await ask(askText, needle);
    const request = lastRequest("chat.send");
    assert.equal(request?.params?.focus?.title,title);
    assert.equal(request?.params?.focus?.selection?.label,selection);
    assert.equal(typeof request?.params?.focus?.message,"number");
    assert.equal(typeof request?.params?.focus?.selection?.path,"string");
  }

  const single = await ask("用内置组合面板做三天产量试算，允许调整日产量。","调整日产量，观察三天累计产出。");
  const daily = slider(single,"日产量");
  const production = await readChart(figure(single,"累计产出"));
  await finalValue(production,15);
  await daily.press("ArrowRight");
  assert.equal(await daily.getAttribute("aria-valuetext"),"6 件");
  await finalValue(production,18);
  assert.deepEqual(await production.getByRole("columnheader").allTextContents(),["周期","数量（件）"]);
  assert.deepEqual(await production.locator("tbody tr").evaluateAll(rows => rows.map(row =>
    Array.from(row.cells, cell => cell.textContent.trim()))),[["1","6"],["2","12"],["3","18"]]);
  assert(await production.getByRole("columnheader",{name:"周期"}).evaluate(el => getComputedStyle(el).textAlign === "end"));
  await verify("I01",single);
  assert.equal(await single.getByRole("button",{name:"展开",exact:true}).count(),0);
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill("展开「三天产量试算」");
  await editor.press("Enter");
  const preview = page.getByRole("complementary",{name:"三天产量试算 面板",exact:true});
  assert.equal(await slider(preview,"日产量").getAttribute("aria-valuetext"),"6 件");
  const splitData = await readChart(figure(preview,"累计产出"));
  assert.deepEqual(await splitData.getByRole("columnheader").allTextContents(),["周期","数量（件）"]);
  await finalValue(splitData,18);
  await shot("I01-split");
  await preview.getByRole("button",{name:"收起",exact:true}).click();
  await daily.waitFor();
  assert.equal(await daily.getAttribute("aria-valuetext"),"6 件");

  const multi = await ask("用内置组合面板试算入库，同时调整每期投入与每期损耗。","投入与损耗都能改变结果。");
  const gross = await readChart(figure(multi,"累计投入"));
  const net = await readChart(figure(multi,"累计净入库"));
  const metric = section(multi,"入库容量试算").locator(".panel-metric-value");
  await finalValue(gross,18);
  await finalValue(net,15);
  assert.equal((await metric.innerText()).trim(),"15");
  await slider(multi,"每期投入").press("ArrowRight");
  await finalValue(gross,21);
  await finalValue(net,18);
  await slider(multi,"每期损耗").press("ArrowRight");
  await finalValue(gross,21);
  await finalValue(net,15);
  assert.equal((await metric.innerText()).trim(),"15");
  const scaleNote = multi.getByText("两图都以件计，纵轴独立；比较数量请读刻度或数据。", { exact: true });
  const note = await scaleNote.boundingBox();
  const chartBounds = await Promise.all(["累计投入", "累计净入库"].map(name => figure(multi,name).boundingBox()));
  assert(note && chartBounds.every(bounds => bounds && bounds.y >= note.y + note.height), "两图口径先于绘图区");
  await verify("I02",multi);
  await multi.getByRole("button",{name:"重置参数",exact:true}).click();
  await finalValue(gross,18);
  await finalValue(net,15);
  assert.equal((await metric.innerText()).trim(),"15");

  const graph = await ask("用内置组合面板展示到货监测，允许选择一个观测点。","从图形明细选择一个观测点。");
  const chart = figure(graph,"到货数量");
  const graphData = await readChart(chart);
  const point = graphData.getByRole("button",{name:/^选择 第二期 .* 14$/});
  await point.press("Enter");
  const selected = chart.getByRole("status",{name:/^已选：/});
  await selected.waitFor();
  const chartSelection = (await selected.getAttribute("aria-label")).replace(/^已选：/,"");
  assert.match(chartSelection,/第二期.*14/);
  assert.equal(await graph.getByRole("button",{name:"展开",exact:true}).count(),0);
  await editor.fill("展开「监测数据选点」");
  await editor.press("Enter");
  const side = page.getByRole("complementary",{name:"监测数据选点 面板"});
  const selectedInSide = side.getByRole("status",{name:/^已选：/});
  await page.setViewportSize({width:1260,height:850});
  assert.equal(await selectedInSide.getAttribute("aria-label"),"已选：" + chartSelection);

  await side.getByRole("button",{name:"收起",exact:true}).click();
  assert.equal(await selected.getAttribute("aria-label"),"已选：" + chartSelection);
  await chart.waitFor();
  await verify("I03",graph);
  await follow(section(graph,"监测数据选点"),"请解释我刚选的到货观测。","在本例中，第二期有 14 件到货。",chartSelection);

  const supply = await ask("用内置组合面板比较供应渠道，能按交付天数排序和选行。","从供应明细中选出交付较快的渠道。");
  const table = supply.getByRole("table",{name:"渠道交付比较"});
  await table.getByRole("button",{name:"天数"}).click();
  const first = table.getByRole("row").nth(1);
  assert.match(await first.innerText(),/南线/);
  await first.press("Enter");
  await supply.getByText("已选：南线 · 3 · 需提前预约",{exact:true}).waitFor();
  await verify("I04",supply);
  await follow(section(supply,"供应选择"),"已选渠道要几天？","南线在本例中需要 3 天。","南线 · 3 · 需提前预约");

  const process = await ask("用内置组合面板做一条可以选阶段的上架时间线。","按阶段核对上架流程。");
  const stage = process.getByRole("button",{name:/抽样检查/});
  await stage.press("Enter");
  await process.getByText("已选：10:30 · 抽样检查",{exact:true}).waitFor();
  assert.equal(await stage.getAttribute("aria-pressed"),"true");
  assert.equal(await process.getByRole("button",{name:/货品签收/}).getAttribute("aria-pressed"),"false");
  await verify("I05",process);
  await follow(section(process,"上架阶段选择"),"我选的阶段安排在几点？","抽样检查安排在 10:30。","10:30 · 抽样检查");

  const narrative = await ask("用内置组合面板分三段呈现：历史消耗统计、补货流程图、可调补货试算。","补货试算不包含运输延误。");
  await figure(narrative,"历史消耗").locator("svg[role=img], .plot svg, canvas").first().waitFor();
  await figure(narrative,"补货路径").locator(".diagram-viewport").getByText("读取库存",{exact:true}).waitFor();
  const blocks = await narrative.locator(".body, section.panel").evaluateAll(nodes =>
    nodes.map(el => el.getAttribute("aria-label") || el.textContent.trim()));
  assert.match(blocks.join("|"), /先看三期消耗。\|仓库消耗回顾\|再找到补货路径。\|仓库补货流程\|最后改变一批数量。\|补货数量试算\|补货试算不包含运输延误。/);
  const estimate = await readChart(figure(narrative,"到货数量估计"));
  await finalValue(estimate,24);
  await slider(narrative,"每批数量").press("ArrowRight");
  await finalValue(estimate,27);
  await verify("I06",narrative);
  await shot("I06-process",figure(narrative,"补货路径"));
  await shot("I06-controls",section(narrative,"补货数量试算"));
}

module.exports = {run};
