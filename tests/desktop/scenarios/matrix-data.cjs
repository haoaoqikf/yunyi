const assert = require("node:assert/strict");

const figure = (reply, name) => reply.getByRole("figure", {name, exact:true});
const panel = (reply, name) => reply.getByRole("region", {name, exact:true});
const text = (reply, value) => reply.getByText(value, {exact:true});

async function drawn(chart, kind) {
  await chart.locator(kind === "canvas" ? "canvas" : ".common-chart svg[role=img], .plot svg").first().waitFor();
}

async function toggleReadout(chart) {
  await chart.getByLabel("图表选项", {exact:true}).click();
  await chart.page().getByRole("menuitemcheckbox",{name:"查看数据", exact:true}).click();
}

async function readout(chart) {
  await toggleReadout(chart);
  const data = chart.getByRole("table", {name:"图表数据"});
  await data.waitFor();
  return data;
}

async function run({page, ask, verify, shot}) {
  {
    const reply = await ask("用内置组合面板展示维修工单 KPI 和月末待处理趋势。", "月末口径只计算仍未关闭的工单。");
    const frame = panel(reply, "维修工单概况");
    const metric = frame.locator(".panel-metric").filter({hasText:"剩余工单"});
    assert.match(await metric.innerText(), /剩余工单\s*24\s*单/);
    const chart = figure(frame, "月末待处理工单");
    await drawn(chart, "svg");
    assert.equal(await frame.locator(".panel-metric").count(), 3);
    const style = await chart.evaluate(el => ({
      marker: el.getAttribute("data-reading-figure"),
      parent: el.parentElement.className,
      parentTags: [...el.parentElement.children].map(child => [child.className, child.getAttribute("data-tone")]),
      inset: getComputedStyle(el.parentElement).paddingLeft,
      group: getComputedStyle(el.parentElement).backgroundColor,
      figure: getComputedStyle(el).backgroundColor,
      token: getComputedStyle(el).getPropertyValue("--figure-surface"),
    }));
    assert(style.marker !== null && style.group !== "rgba(0, 0, 0, 0)" && parseFloat(style.inset) >= 12,
      "主要指标和相邻折线应处于同一浅底阅读单元：" + JSON.stringify(style));
    await verify("D01", reply);
  }
  {
    const reply = await ask("用内置组合面板并排对照仓库入库柱状图和出库折线图，说明坐标口径。", "不能用柱子和折线的屏幕高度直接比较绝对数量。");
    const frame = panel(reply, "仓库作业双图对照");
    const inbound = figure(frame, "入库箱数");
    const outbound = figure(frame, "出库箱数");
    await drawn(inbound, "svg");
    await drawn(outbound, "svg");
    const a = await inbound.boundingBox(), b = await outbound.boundingBox();
    assert(a && b && a.x < b.x && Math.abs(a.y - b.y) < 2, "宽窗同一组需横向对照");
    const figureSurface = locator => locator.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.backgroundColor, css.paddingLeft];
    });
    assert.deepEqual(await figureSurface(inbound), await figureSurface(outbound), "并排对照的两张图应采用相同的背景和内边距");
    const scaleNote = await text(frame,"两图共用日期和箱数单位，但纵轴刻度独立。").boundingBox();
    assert(scaleNote && scaleNote.y + scaleNote.height <= Math.min(a.y, b.y), "独立纵轴须在两图之前可见");
    await verify("D02",reply);
  }
  {
    const reply = await ask("用内置组合面板的单张柱线组合图对照每日实际产量与计划。", "同一坐标轴对比当天计划与实际。");
    const frame = panel(reply,"实际与计划同图");
    const chart = figure(frame,"每日产量与计划");
    await drawn(chart,"canvas");
    assert.equal(await frame.getByRole("figure").count(), 1, "不得拆成两张独立坐标轴的图");
    const data = await readout(chart);
    await data.getByRole("columnheader",{name:/实际产量.*吨/}).waitFor();
    await data.getByRole("columnheader",{name:/计划产量.*吨/}).waitFor();
    const last = data.getByRole("row",{name:/周三/});
    await last.getByText("49",{exact:true}).waitFor();
    await last.getByText("42",{exact:true}).waitFor();
    await verify("D03", reply);
    const ticks = await page.evaluateHandle(() => {
      const proto = CanvasRenderingContext2D.prototype;
      const paint = proto.fillText;
      const marks = new Map();
      proto.fillText = function(text,x,y,...rest) {
        if (this.canvas.closest("figure")?.ariaLabel === "每日产量与计划" && /^-?[0-9]+$/.test(text)
          && this.textAlign === "right") {
          const at = this.getTransform().transformPoint({x,y});
          marks.set(Number(text), {x:at.x, y:at.y});
        }
        return paint.call(this,text,x,y,...rest);
      };
      return {marks, restore:() => { proto.fillText = paint; }};
    });
    try {
      for (const [width,height,colorScheme] of [[390,845,"dark"], [1440,1040,"light"]]) {
        await ticks.evaluate(value => value.marks.clear());
        await page.setViewportSize({width,height});
        await page.emulateMedia({colorScheme, reducedMotion:"reduce"});
        const painted = await page.waitForFunction(({marks}) => marks.has(0)
          && [...marks.keys()].some(value => value >= 49), ticks, {timeout:6000});
        await painted.dispose();
        const rows = await ticks.evaluate(({marks}) => [...marks.entries()].sort(([a],[b]) => a-b));
        assert(rows.length >= 3 && rows.length <= 6 &&
          rows.every(([,mark], i) => i === 0 || rows[i-1][1].y - mark.y >= 18),
          `${colorScheme} 显示真实量程和不重叠的柱线纵轴刻度：${JSON.stringify(rows)}`);
        await shot("D03-axis-"+colorScheme, chart);
      }
    } finally {
      await ticks.evaluate(value => value.restore());
      await ticks.dispose();
    }
  }
  {
    const reply = await ask("用内置组合面板把维修支出环形图与详细数据表放在一起。","合计 36 万元，构成图和表格使用同一份金额。");
    const frame = panel(reply,"维修支出构成");
    const chart = figure(frame,"维修支出份额");
    await drawn(chart,"canvas");
    await chart.page().waitForFunction(el => {
      const context = el.getContext("2d");
      return context.getImageData(Math.round(el.width / 2 + Math.min(el.width, el.height) * .30),
        Math.round(el.height / 2), 1, 1).data[3] > 240;
    }, await chart.locator("canvas").elementHandle());
    await text(chart,"备件").waitFor();
    const table = frame.getByRole("table",{name:"分项支出"});
    const amount = table.getByRole("button",{name:"支出（万元）"});
    await amount.click();
    assert.match(await table.getByRole("row").nth(1).innerText(), /运输\s*6/);
    assert.match(await table.getByRole("row").last().innerText(), /备件\s*18/);
    await table.getByRole("cell", {name: /完整标记END/}).waitFor();
    const graphBox = await chart.boundingBox(), tableBox = await table.boundingBox();
    assert(tableBox && graphBox && tableBox.y >= graphBox.y + graphBox.height - 1,
      "含长说明的表格应在图下方占完整一行，不挤成窄缝");
    const viewport = page.viewportSize();
    async function readable(target, width) {
      const fit = await target.evaluate(el => {
        const box = el.closest(".table-scroll");
        const long = el.querySelector("td:last-child");
        const note = [...el.querySelectorAll("td:last-child")].find(cell => cell.textContent.includes("完整标记END"));
        const unit = el.querySelector(".sortable-heading-unit");
        const range = document.createRange();
        range.selectNodeContents(unit);
        const textLines = Array.from(range.getClientRects());
        const unitBounds = unit.getBoundingClientRect();
        const heading = unit.closest("th").getBoundingClientRect();
        range.selectNodeContents(el.querySelector("th:first-child .sortable-heading-caption"));
        const itemLines = range.getClientRects().length;
        return {width:box.clientWidth, scroll:box.scrollWidth,
          height:note.offsetHeight, noteWidth:long.clientWidth, whiteSpace:getComputedStyle(note).whiteSpace,
          unit:unit.textContent, lines:textLines.length, itemLines, unitFits:unitBounds.left >= heading.left && unitBounds.right <= heading.right + 1,
          numericAlignment:[...el.querySelectorAll("td:nth-child(2)")].map(cell => getComputedStyle(cell).textAlign)};
      });
      assert(fit.scroll <= fit.width + 1 && fit.height > 32 && fit.noteWidth >= fit.width * .5 && fit.whiteSpace === "normal",
        `宽度 ${width} 的长中文表格必须完整换行且无需横向拖动：${JSON.stringify(fit)}`);
      assert(fit.unit === "（万元）" && fit.lines === 1 && fit.itemLines === 1 && fit.unitFits &&
        fit.numericAlignment.every(value => value === "right" || value === "end"),
        `宽度 ${width} 的金额单位不拆字，数字右对齐：${JSON.stringify(fit)}`);
    }
    try {
      for (const width of [viewport.width, 960]) {
        await page.setViewportSize({...viewport, width});
        await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
        await readable(table, width);
      }
      await page.setViewportSize({...viewport,width:390});
      await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
      const recordList = frame.getByRole("region",{name:"分项支出",exact:true});
      await recordList.waitFor();
      const summaryUnit = recordList.getByText("支出（万元）", { exact: true }).first();
      await summaryUnit.waitFor();
      const metrics = await recordList.locator(".compact-table-summary-value").all();
      assert.equal(metrics.length, 3, "三条收起的记录都有第一数值列");
      assert.equal(await metrics[0].getAttribute("aria-label"), "支出（万元）：6");
      const summaryBox = await summaryUnit.boundingBox();
      const valueBox = await metrics[0].boundingBox();
      assert(summaryBox && valueBox && Math.abs(summaryBox.x + summaryBox.width - valueBox.x - valueBox.width) < 2,
        "窄窗单位与首个金额共享同一右边缘");
      const longRecord = recordList.locator("li").filter({hasText:"备件"});
      await longRecord.locator(".disclosure-trigger").press("Enter");
      await longRecord.getByText(/完整标记END/).waitFor();
      assert(await longRecord.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await longRecord.getByText("支出（万元）",{exact:true}).waitFor();
      await recordList.locator(".compact-table-sort > .disclosure-trigger").press("Enter");
      const narrowAmount = recordList.getByRole("button",{name:"支出（万元）",exact:true});
      await narrowAmount.press("Enter");
      assert.match(await recordList.locator("li").first().locator(".disclosure-trigger").innerText(),/备件\s*18/);
      await narrowAmount.press("Enter");
      assert.match(await recordList.locator("li").first().locator(".disclosure-trigger").innerText(),/运输\s*6/);
      await page.setViewportSize({width:1100,height:900});
      assert.equal(await frame.getByRole("button",{name:"展开",exact:true}).count(),0);
      const editor=page.getByRole("textbox",{name:"消息",exact:true});
      await editor.fill("展开「维修支出构成」");
      await editor.press("Enter");
      const preview = page.getByRole("complementary",{name:"维修支出构成 面板",exact:true});
      const sideTable = preview.getByRole("table",{name:"分项支出"});
      const sideRecords = preview.getByRole("region",{name:"分项支出",exact:true});
      await sideTable.or(sideRecords).waitFor();
      if (await sideTable.isVisible()) {
        await readable(sideTable,"分栏");
        assert.match(await sideTable.getByRole("row").nth(1).innerText(), /运输\s*6/, "展开保留升序");
        await sideTable.getByRole("button",{name:"支出（万元）"}).press("Enter");
        assert.match(await sideTable.getByRole("row").nth(1).innerText(), /备件\s*18/);
        await sideTable.getByRole("cell",{name:/完整标记END/}).waitFor();
      } else {
        await sideRecords.locator(".compact-table-sort > .disclosure-trigger").press("Enter");
        assert.match(await sideRecords.locator("li").first().locator(".disclosure-trigger").innerText(),/运输\s*6/, "展开保留升序");
        await sideRecords.getByRole("button",{name:"支出（万元）",exact:true}).press("Enter");
        assert.match(await sideRecords.locator("li").first().locator(".disclosure-trigger").innerText(),/备件\s*18/);
        const record = sideRecords.locator("li").filter({hasText:"备件"});
        await record.locator(".disclosure-trigger").press("Enter");
        await record.getByText(/完整标记END/).waitFor();
        assert(await record.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      }
      await shot("D04-split-table",sideTable.or(sideRecords));
      await preview.getByRole("button",{name:"收起",exact:true}).click();
      await frame.waitFor();
    } finally {
      await page.setViewportSize(viewport);
    }
    await verify("D04",reply);
  }
  {
    const reply = await ask("在内置组合面板放入客服会话时长直方图、班次热力图和异常说明。","缺失值不填成零，抽样不代表全部会话。");
    const frame = panel(reply,"客服时长异常复盘");
    await drawn(figure(frame,"会话时长分布"),"canvas");
    const heat = figure(frame,"各班次平均处理时间");
    await drawn(heat,"canvas");
    await text(frame,"周三晚班 51 分钟，优先复盘长会话；周二晚班没有数据。").waitFor();
    const scale = heat.getByRole("group", { name: "热力图图例", exact: true });
    await text(scale, "0 分钟").waitFor();
    await text(scale, "51 分钟").waitFor();
    await text(scale, "— 无数据").waitFor();
    const data = await readout(heat);
    await data.getByRole("row",{name:/周三.*晚班|晚班.*周三/}).getByText("51",{exact:true}).waitFor();
    await data.getByRole("row",{name:/周一.*白班|白班.*周一/}).getByText("0",{exact:true}).waitFor();
    await data.getByRole("row",{name:/周二.*晚班|晚班.*周二/}).getByText("—",{exact:true}).waitFor();
    await toggleReadout(heat);
    await data.waitFor({state:"hidden"});
    await verify("D05",reply);
  }
  {
    const reply = await ask("用内置组合面板将上线延迟曲线与切流和扩容的里程碑时间线放在一起。","时间相邻能帮助定位，不能单凭这张图断定原因。");
    const frame = panel(reply,"上线阶段与延迟");
    const chart = figure(frame,"上线期间响应延迟");
    await drawn(chart,"svg");
    const timeline = panel(frame,"上线里程碑").getByRole("list");
    assert.equal(await timeline.getByRole("listitem").count(), 3);
    assert.match(await timeline.getByRole("listitem").nth(1).innerText(), /周二\s*开始切流\s*峰值 410 毫秒/);
    const data = await readout(chart);
    await data.getByRole("columnheader",{name:/延迟.*毫秒/}).waitFor();
    await data.getByRole("row",{name:/周二/}).getByText("410",{exact:true}).waitFor();
    await toggleReadout(chart);
    await data.waitFor({state:"hidden"});
    await verify("D06",reply);
  }
}

module.exports = {run};
