const assert = require("node:assert/strict");

const figure = (reply, name) => reply.getByRole("figure", {name, exact: true});
const diagramNodes = (part) => part.locator("[data-diagram-node]");
const diagramEdges = (part) => part.locator("[data-diagram-edge]");

async function transcript(part, pattern) {
  await part.getByLabel("图形选项", {exact:true}).click();
  await part.page().getByRole("menuitemcheckbox",{name:"查看文字结构", exact:true}).click();
  await part.locator(".diagram-transcript").getByText(pattern).waitFor();
}

async function fitsDiagram(page, part) {
  const viewport = part.locator(".diagram-viewport");
  await page.waitForFunction(node => {
    const width = node.clientWidth;
    const bounds = node.getBoundingClientRect();
    return width > 0 && node.scrollWidth <= width + 2 &&
      [...node.querySelectorAll('[data-diagram-node], [data-gantt-tick]')].every(item => {
        const rect = item.getBoundingClientRect();
        return rect.left >= bounds.left - 2 && rect.right <= bounds.right + 2;
      });
  }, await viewport.elementHandle());
}

async function run({page, ask, verify, shot}) {
  let reply = await ask("做一个报销审核的内置组合面板，把流程图和可展开的操作步骤放在一起。", "缺少附件时先补齐，不要重复提交。");
  let part = figure(reply, "报销审核流程");
  await part.locator(".diagram-viewport").getByText("凭证齐全？", {exact:true}).waitFor();
  await transcript(part, /补齐凭证 → 凭证齐全.*重新核对/);
  const step = reply.getByRole("button", {name:/核对凭证清单/});
  await step.press("Enter");
  await reply.getByText("逐项确认发票、行程单与报销金额一致。", {exact:true}).waitFor();
  await verify("E01", reply);

  reply = await ask("先画架构图，再配一张流程图说明单次查询请求。", "架构图说明归属，流程图说明单次请求顺序。");
  const architecture = figure(reply, "查询服务分层");
  await diagramNodes(architecture).filter({hasText:"本地数据库"}).waitFor();
  assert.equal(await diagramEdges(architecture).count(), 2);
  const request = figure(reply, "订单请求流程");
  await request.locator(".diagram-viewport").getByText("返回订单摘要", {exact:true}).waitFor();
  assert.equal(await reply.getByRole("button", {name:"展开", exact:true}).count(), 1);
  await verify("E02", reply);
  for (const [width, height, colorScheme] of [[390, 845, "dark"], [1440, 1040, "light"]]) {
    await page.setViewportSize({width, height});
    await page.emulateMedia({colorScheme, reducedMotion:"reduce"});
    await fitsDiagram(page, architecture);
    const headers = await architecture.locator("[data-diagram-layer]").evaluateAll(groups => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d");
      const luminance = value => {
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        const pixel = ctx.getImageData(0, 0, 1, 1).data;
        return [0.2126, 0.7152, 0.0722].reduce((total, weight, i) => {
          const channel = pixel[i] / 255;
          return total + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
        }, 0);
      };
      return groups.map(group => {
        const text = group.querySelector("text");
        const style = getComputedStyle(text);
        const fg = luminance(style.fill);
        const rect = group.querySelector("rect");
        const gradient = /^url\(#(.+)\)$/.exec(rect.getAttribute("fill"));
        const stops = gradient ? [...document.getElementById(gradient[1]).querySelectorAll("stop")]
          .map(stop => getComputedStyle(stop).stopColor) : [getComputedStyle(rect).fill];
        const contrast = Math.min(...stops.map(stop => {
          const bg = luminance(stop);
          return (Math.max(fg,bg) + 0.05) / (Math.min(fg,bg) + 0.05);
        }));
        return {text: text.textContent, contrast,
          size: parseFloat(style.fontSize), weight: Number(style.fontWeight)};
      });
    });
    assert.deepEqual(headers.map(({text}) => text), ["接入层", "服务层", "数据层"]);
    assert(headers.every(({contrast,size,weight}) => contrast >= 7 && size >= 13 && weight >= 600),
      `${colorScheme} 架构分组名相对真实分组底色至少 7:1，标题字重与大小清楚：${JSON.stringify(headers)}`);
    console.log("PASS architecture headers", colorScheme, headers.map(({contrast}) => contrast.toFixed(2)));
    await shot("E02-architecture-" + colorScheme, architecture);
  }

  reply = await ask("做一个导出任务的内置组合面板，比照状态图和时序图。", "状态变化以任务回执为准。");
  const state = figure(reply, "导出任务状态");
  await state.locator('[data-diagram-node="queued"] circle').waitFor();
  assert.equal(await state.locator('[data-diagram-node="success"] circle').count(), 2);
  const sequence = figure(reply, "导出消息时序");
  await sequence.getByRole("img", {name:"导出消息时序"}).waitFor();
  assert.equal(await diagramEdges(sequence).count(), 4);
  await transcript(sequence, /执行器 → 桌面.*发送完成回执/);
  await verify("E03", reply);
  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await fitsDiagram(page, sequence);
  assert.equal(await sequence.locator(".diagram-viewport").getAttribute("tabindex"),null,
    "无溢出的时序图不占键盘停靠点");
  assert(await sequence.locator("[data-sequence-message] tspan:nth-child(2)").count() > 0,
    "窄窗仍展示较长消息的第二行");
  assert.equal(await diagramNodes(sequence).count(), 3);
  assert.equal(await diagramEdges(sequence).count(), 4);
  await shot("E03-sequence-compact", sequence);
  if (process.env.YUNYI_AUDIT_DIAGRAM_SCREENSHOT) {
    await sequence.evaluate(el => el.scrollIntoView({block:"center"}));
    await page.screenshot({path:process.env.YUNYI_AUDIT_DIAGRAM_SCREENSHOT});
  }
  await page.setViewportSize({width:1440,height:1040});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});

  reply = await ask("做一个交付排期的内置组合面板，配上甘特图和关键里程碑时间线。", "日期为样例；同日开始和结束计为一天。");
  const gantt = figure(reply, "交付排程");
  const bands = gantt.locator("[data-gantt-band]");
  await bands.last().waitFor();
  assert.equal(await bands.count(), 3);
  const [day, three] = await bands.evaluateAll(elements => elements.slice(0,2).map(el => +el.getAttribute("width")));
  assert(Math.abs(three / day - 3) < 0.01, "含结束日，三天任务条应为单日里程碑的三倍");
  await reply.getByRole("region",{name:"关键里程碑"}).getByText("验收交付",{exact:true}).waitFor();
  await verify("E04", reply);
  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await fitsDiagram(page, gantt);
  assert.equal(await gantt.locator("[data-gantt-tick='2026-12-10']").count(), 1);
  assert.equal(await bands.count(), 3);
  const [narrowDay, narrowThree] = await bands.evaluateAll(elements => elements.slice(0,2).map(el => +el.getAttribute("width")));
  assert(Math.abs(narrowThree / narrowDay - 3) < 0.01, "窄窗不改变任务时长比例");
  await shot("E04-gantt-compact", gantt);
  await page.setViewportSize({width:1440,height:1040});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});

  reply = await ask("做一个客户订单的内置组合面板，展示 ER 图和订单字段表。", "字段表保留关系图之外的字段约束。");
  const er = figure(reply, "客户订单实体关系");
  await er.locator('[data-er-field="customer_id"]').waitFor();
  assert.equal(await er.locator('[data-er-cardinality="to"]').textContent(), "0..*");
  const table = reply.getByRole("table",{name:"订单字段说明"});
  await table.getByRole("cell",{name:"必填，引用客户",exact:true}).waitFor();
  await table.getByRole("button",{name:"字段",exact:true}).press("Enter");
  assert.match(await table.getByRole("row").nth(1).innerText(), /^amount/);
  await verify("E05", reply);
  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  const diagram = er.locator(".diagram-viewport");
  await page.waitForFunction(node => {
    const cards = Array.from(node.querySelectorAll("[data-diagram-node]"), card => card.getBoundingClientRect());
    return node.scrollWidth <= node.clientWidth + 2 && cards.length === 2 && cards[0].bottom < cards[1].top;
  }, await diagram.elementHandle());
  assert.equal(await er.getByText("↔ 左右滚动查看", {exact:true}).count(), 0);
  assert.equal(await er.locator('[data-er-cardinality="from"]').textContent(), "1");
  assert.equal(await er.locator('[data-er-cardinality="to"]').textContent(), "0..*");
  await transcript(er, /客户（1） ↔ 订单（0\.\.\*） · 下单/);
  await shot("E05-narrow-entities", er);
  await page.setViewportSize({width:1440,height:1040});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});

  reply = await ask("做一个开放日报名的内置组合面板，把报名流程图和阶段转化漏斗图放在一起。", "各阶段取同一批报名者，人数不是累计值。");
  part = figure(reply, "开放日报名流程");
  await part.locator(".diagram-viewport").getByText("到场签到", {exact:true}).waitFor();
  const funnel = figure(reply, "开放日阶段转化");
  await funnel.locator("canvas").waitFor();
  await funnel.getByLabel("图表选项",{exact:true}).click();
  await funnel.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const readout = funnel.getByRole("table");
  await readout.getByRole("row",{name:/确认.*72/}).waitFor();
  await readout.getByRole("row",{name:/到场.*63/}).waitFor();
  await verify("E06", reply);

  reply = await ask("做一张四方交付时序和一张跨年的长项目甘特图。", "长排程以实际日期为准。");
  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  for (const name of ["四方交付时序","跨年交付计划"]) {
    const wide = figure(reply,name);
    const viewport = wide.locator(".diagram-viewport");
    await wide.getByText("↔ 左右滚动查看", {exact:true}).waitFor();
    assert.equal(await viewport.getAttribute("role"),"region");
    assert.equal(await viewport.getAttribute("tabindex"),"0");
    await viewport.scrollIntoViewIfNeeded();
    await viewport.focus();
    await viewport.press("ArrowRight");
    await page.waitForFunction(node => node.scrollLeft > 0, await viewport.elementHandle());
  }
  await transcript(figure(reply,"跨年交付计划"), /2026-12-28 至 2027-01-18/);
  console.log("PASS dense presets keep keyboard scrolling");
}

module.exports = { run };
