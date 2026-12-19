const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");

async function narrowLegend(page, input) {
  await page.setViewportSize({width:390,height:845});
  await input.fill("画环形图比较亚太与其他渠道的美元份额。");
  await input.press("Enter");
  const settlement = page.getByRole("figure",{name:"跨境结算份额",exact:true});
  const legend = settlement.getByRole("button",{name:"亚太直接渠道收入",exact:true});
  await legend.waitFor();
  const measure = () => legend.evaluate(el => {
    const item = el.getBoundingClientRect();
    const category = el.querySelector(".circular-category").getBoundingClientRect();
    const amount = el.querySelector(".circular-amount").getBoundingClientRect();
    const share = el.querySelector(".circular-share").getBoundingClientRect();
    return {category:category.width, lineOverflow:el.scrollWidth-el.clientWidth,
      amount:amount.right-item.right, share:share.right-item.right};
  });
  for (const [width,height] of [[390,845],[1440,960]]) {
    await page.setViewportSize({width,height});
    const geometry = await measure();
    assert(geometry.category >= 65 && geometry.lineOverflow <= 1 && geometry.amount <= 1 && geometry.share <= 1,
      width + "px 时图例的分类名、原值和份额均可读：" + JSON.stringify(geometry));
  }
  const details = await legend.getAttribute("aria-description");
  assert.match(details, /1234567890123456 USD-constant-2020-dollar/);
  assert.match(details, /90.9%/);
  const renderedAmount = await legend.locator(".circular-amount").innerText();
  assert.equal(renderedAmount, "1234567890123456 USD-constant-2020-dollar");
  await legend.press("Space");
  assert.equal(await legend.getAttribute("aria-pressed"), "false");
  await legend.press("Space");
  assert.equal(await legend.getAttribute("aria-pressed"), "true");
  console.log("PASS 390px 与宽窗的环图图例：保留完整分类、精确金额与份额，可用键盘切换");
}

async function sequences(page, input) {
  await input.fill("给我对照显示连续数列在微小横轴间隔、接近采样和门槛限制下的响应。");
  await input.press("Enter");
  await page.getByText("数列验收如下。",{exact:true}).waitFor();
  const figure = (name) => page.getByRole("figure",{name,exact:true});
  async function cells(name) {
    await figure(name).getByRole("button",{name:"图表选项",exact:true}).click();
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    return figure(name).getByRole("table").locator("tbody tr").evaluateAll(rows =>
      rows.map(row => [...row.cells].map(cell => cell.textContent.trim())));
  }
  assert.deepEqual(await cells("微小区间"), [["结果","0","0"],["结果","1e-10","1e-10"],["结果","2e-10","2e-10"]]);
  assert.deepEqual((await cells("精细柱距")).map(([x]) => x), ["1.00000001","1.00000002","1.00000003"]);
  const response = figure("门槛响应");
  const empty = response.getByText("当前参数下暂无可绘制的数据。",{exact:true});
  await empty.waitFor();
  assert.equal(await response.locator("canvas, .common-chart svg").count(),0);
  await page.getByRole("slider",{name:"门槛"}).press("Home");
  await empty.waitFor({state:"detached"});
  await response.locator("canvas, .common-chart svg").first().waitFor();
  if (process.env.YUNYI_AUDIT_CHART_SCREENSHOT) {
    await response.evaluate(el => el.scrollIntoView({block:"center"}));
    await page.screenshot({path:process.env.YUNYI_AUDIT_CHART_SCREENSHOT});
  }
  console.log("PASS 连续数列：微小区间不过界、精细坐标不重名、无值状态随用户参数变化恢复");
}

async function statistics(page) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const input = page.getByRole("textbox", { name: "消息" });
  if (process.env.YUNYI_STATISTICS_SEQUENCES_ONLY === "1") return sequences(page, input);
  if (process.env.YUNYI_STATISTICS_LEGEND_ONLY === "1") return narrowLegend(page, input);
  await input.fill("展示组合图、分布、热力图和构成，并让我查看实际数据。");
  await input.press("Enter");
  const reply = page.locator("article[id^='msg-'][data-author=assistant]").first();
  await reply.getByText("统计图如下。").waitFor({timeout:12000}).catch(async error => {
    assert.equal(await page.getByText("核心返回了不兼容的消息。", {exact:true}).count(),0,
      "多个独立图表属于一个组合位时，桌面不能把已完成回答判为协议不兼容");
    throw error;
  });
  assert.equal(await page.getByText("核心返回了不兼容的消息。", {exact:true}).count(),0);
  await page.reload();
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await reply.getByText("统计图如下。").waitFor();
  await reply.getByRole("figure", {name:"不等间隔检测",exact:true}).waitFor();
  await reply.getByRole("figure", {name:"比例圆环",exact:true}).waitFor();
  assert.equal(await reply.locator('[data-chart-slot="统计方式验收"]').count(),1,
    "重开后多个子图继续由同一个组合位呈现");
  console.log("PASS 多个独立图表共用一个展示位：生成可完成，重新打开保留同一个组合位");
  if (process.env.YUNYI_STATISTICS_GROUP_ONLY === "1") return;
  const figure = (name) => reply.getByRole("figure", { name, exact: true });
  async function table(name) {
    const parent = figure(name);
    const drawing = parent.locator("canvas, .common-chart svg[role=img]").first();
    await drawing.waitFor();
    await page.waitForFunction((element) => {
      if (element instanceof SVGElement) return element.querySelectorAll("path, circle, rect").length > 0;
      const context = element.getContext("2d");
      if (!context) return false;
      const pixels = context.getImageData(0, 0, element.width, element.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value !== 0);
    }, await drawing.elementHandle());
    await parent.locator("[aria-label=图表选项]").click();
    await parent.page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true }).click();
    return parent.getByRole("table");
  }
  const numeric = await table("不等间隔检测");
  await numeric.getByRole("columnheader", { name: "浓度（毫克）" }).waitFor();
  const missing = numeric.getByRole("row").nth(2);
  await missing.getByRole("cell", { name: "—" }).waitFor();
  assert.equal(await missing.getByRole("button").count(), 0, "缺失的观测点不能选成零");
  await numeric.getByRole("button", { name: /检查值 · 10 .*18/ }).click();
  await figure("不等间隔检测").getByText(/已选：检查值.*10.*18 毫克/).waitFor();

  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {configurable:true, value:async text => {
      window.__auditCopiedChartData = text;
    }});
  });
  await figure("不等间隔检测").locator("[aria-label=图表选项]").click();
  await page.getByRole("menuitem", {name:"复制数据",exact:true}).click();
  await page.waitForFunction(() => !!window.__auditCopiedChartData);
  assert.match(await page.evaluate(() => window.__auditCopiedChartData), /(?:^|\t)-1\t8(?:\n|$)/, "负坐标按原始数值粘贴");
  await page.evaluate(() => delete navigator.clipboard.writeText);

  const mixed = await table("预估与实测");
  await mixed.getByRole("columnheader", { name: "预估（吨）" }).waitFor();
  const zero = mixed.getByRole("row", { name: /乙日/ });
  await zero.getByRole("button", { name: /实测（吨） 0/ }).click();
  await zero.getByRole("cell", { name: "—" }).waitFor();

  const hist = await table("处理时长分布");
  assert.deepEqual(await hist.getByRole("row").evaluateAll((rows) =>
    rows.slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))), [
    ["[0, 1)", "1"], ["[1, 2)", "2"], ["[2, 3)", "1"], ["[3, 4]", "3"],
  ], "样本只计数一次、仅末箱包含上界");

  const decimalHist = await table("签收耗时分布");
  assert.deepEqual(await decimalHist.getByRole("row").evaluateAll((rows) =>
    rows.slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))), [
    ["[1.1, 2.175)", "3"], ["[2.175, 3.25)", "3"], ["[3.25, 4.325)", "1"], ["[4.325, 5.4]", "2"],
  ]);
  await decimalHist.getByRole("button", { name: /4.325.*5.4.*2/ }).click();
  await figure("签收耗时分布").getByText(/已选：.*4.325.*5.4.*2/).waitFor();

  for (const [name, expected] of [
    ["小数分界验收", [["[0.2, 0.3)", "2"], ["[0.3, 0.4]", "2"]]],
    ["窄区间验收", [["[123.4, 123.4000005)", "2"], ["[123.4000005, 123.400001]", "3"]]],
  ]) {
    const readout = await table(name);
    assert.deepEqual(await readout.getByRole("row").evaluateAll(rows =>
      rows.slice(1).map(row => [...row.querySelectorAll("td")].map(cell => cell.textContent))), expected);
    if (name === "小数分界验收") {
      await readout.getByRole("button", { name: /0.3.*0.4.*2/ }).press("Enter");
      await figure(name).getByText("已选：[0.3, 0.4] · 2 单", { exact: true }).waitFor();
    }
  }

  const heat = await table("区域满意度");
  await heat.getByRole("columnheader", { name: "评分（分）" }).waitFor();
  for (const absent of ["上午 乙区", "夜班 甲区", "夜班 乙区"]) {
    const row = heat.getByRole("row", { name: new RegExp(absent) });
    await row.getByRole("cell", { name: "—", exact: true }).waitFor();
    assert.equal(await row.getByRole("button").count(), 0);
  }
  const zeroHeat = heat.getByRole("button", { name: /^选择 上午 · 甲区.* 0$/ });
  await zeroHeat.press("Enter");
  await figure("区域满意度").getByText("已选：上午 · 甲区 · 0 分", { exact: true }).waitFor();
  const matrix = figure("区域满意度");
  await matrix.getByRole("group", {name: "热力图图例"}).getByText(/无数据/).waitFor();
  const keyRect = await matrix.getByRole("group", {name: "热力图图例"}).boundingBox();
  const matrixRect = await matrix.locator(".plot").boundingBox();
  assert(keyRect && matrixRect && keyRect.y + keyRect.height <= matrixRect.y,
    "同色可以代表不同数值，色阶应在用户读图之前出现");
  await heat.getByRole("button", { name: /晚上 · 乙区.*9/ }).click();
  await figure("区域满意度").getByText(/已选：晚上 · 乙区 · 9 分/).waitFor();
  assert.equal(await figure("非法单元不展示").count(), 0, "核心不接受越界坐标");

  for (const name of ["配比构成", "比例圆环"]) {
    const data = await table(name);
    await data.getByRole("row", { name: /材料丙/ }).getByRole("cell", { name: "—" }).waitFor();
    await data.getByRole("button", { name: /材料甲.*3/ }).click();
    await figure(name).getByText(/已选：材料甲 · 3 吨/).waitFor();
  }
  const pie = figure("配比构成");
  const pieSVG = pie.locator(".common-chart svg");
  const paintedPie = pieSVG.locator('path[fill]:not([fill="transparent"])');
  await paintedPie.nth(1).waitFor();
  const swatch = (name) => pie.getByRole("group", {name:"饼图图例"}).getByRole("button", {name,exact:true});
  const sliceColor = (control) => control.locator("i").evaluate(el => getComputedStyle(el).backgroundColor);
  const wedgeColor = (index) => paintedPie.nth(index).evaluate(el => getComputedStyle(el).fill);
  assert.equal(await wedgeColor(0), await sliceColor(swatch("材料甲")), "饼图份额排序不改变类别颜色");
  const pieBox = await pieSVG.boundingBox();
  await pieSVG.click({position:{x:pieBox.width*.70,y:pieBox.height*.30}});
  await pie.getByText("已选：材料甲 · 3 吨", {exact:true}).waitFor();
  await pieSVG.click({position:{x:pieBox.width*.30,y:pieBox.height*.30}});
  await pie.getByText("已选：材料乙 · 1 吨", {exact:true}).waitFor();
  await page.emulateMedia({reducedMotion:"reduce"});
  const pieToggle = swatch("材料甲");
  const beforeToggle = await pieSVG.boundingBox();
  await pieToggle.press("Space");
  assert.equal(await pieToggle.getAttribute("aria-pressed"), "false");
  assert(await pieToggle.evaluate(el => el.matches(":focus-visible")), "图例切换保留可见焦点");
  assert.equal(await paintedPie.count(), 1);
  const afterToggle = await pieSVG.boundingBox();
  assert.equal(afterToggle.width, beforeToggle.width);
  assert.equal(afterToggle.height, beforeToggle.height, "图例切换保持同尺寸绘图区");
  assert.equal(await wedgeColor(0), await sliceColor(swatch("材料乙")), "饼图隐藏大份额后，其他扇区保留原色");
  await pieToggle.press("Space");
  assert.equal(await pieToggle.getAttribute("aria-pressed"), "true");
  const ring = figure("比例圆环");
  const ringPlot = ring.locator(".plot");
  const ringCanvas = ringPlot.locator("canvas");
  for (const [width, scheme] of [[390, "dark"], [1360, "light"]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await ringPlot.scrollIntoViewIfNeeded();
    const marks = await page.waitForFunction(el => {
      const {width, height} = el, ctx = el.getContext("2d");
      const x = width / 2, y = height * .5, d = Math.min(width, height);
      const alpha = (r, theta) => ctx.getImageData(Math.round(x + d*r*Math.sin(theta)),
        Math.round(y - d*r*Math.cos(theta)), 1, 1).data[3];
      if (alpha(.30, Math.PI/4) < 240 || alpha(.30, 7*Math.PI/4) < 240) return false;
      const interior = [0, .075, .14, .21].map(r => alpha(r, Math.PI/4));
      const sample = (i) => [...ctx.getImageData(Math.round(x+d*.30*Math.sin(i*Math.PI/180)),
        Math.round(y-d*.30*Math.cos(i*Math.PI/180)),1,1).data].join(",");
      const first = sample(20), last = sample(340);
      const arc = Array.from({length:360}, (_, i) => sample(i));
      return { interior, first, last, split: arc.filter(c => c === first).length / arc.filter(c => c === first || c === last).length };
    }, await ringCanvas.elementHandle());
    const geometry = await marks.jsonValue();
    await marks.dispose();
    assert.deepEqual(geometry.interior, [0,0,0,0], `图中心和内环位置均空白：${scheme}`);
    assert.notEqual(geometry.first, geometry.last, "两段有不同填色");
    assert(Math.abs(geometry.split - .75) < .02, `环段保持 3:1 原比例：${JSON.stringify(geometry)}`);
    const area = await ringCanvas.boundingBox();
    const r = Math.min(area.width, area.height) * .30 / Math.sqrt(2);
    const hit = { x: area.width / 2 - r, y: area.height * .5 - r };
    if (process.env.YUNYI_CHAT_LAYOUT_EVIDENCE) {
      const dir = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
      fs.mkdirSync(dir, { recursive: true });
      await ring.screenshot({path:join(dir,`比例圆环-${scheme}.png`)});
    }
    await ringCanvas.hover({ position: hit });
    await ringPlot.getByText("材料乙 · 1 吨", {exact:true}).waitFor();
    await ringCanvas.click({ position: hit });
    await ring.getByText("已选：材料乙 · 1 吨", {exact:true}).waitFor();
    const key = ring.getByRole("button", {name:/材料甲.*3/});
    await page.keyboard.press("Tab");
    await key.focus();
    assert(await key.evaluate(el => el.matches(":focus-visible")), "数据按键保留可见键盘焦点");
    await key.press("Enter");
    await ring.getByText("已选：材料甲 · 3 吨", {exact:true}).waitFor();
    const toggle = ring.getByRole("group", {name:"环形图图例"}).getByRole("button", {name:"材料乙",exact:true});
    await toggle.press("Space");
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    await page.waitForFunction(({el,preserved}) => {
      const d = Math.min(el.width,el.height) * .30 / Math.sqrt(2);
      return [...el.getContext("2d").getImageData(Math.round(el.width/2-d), Math.round(el.height/2-d),1,1).data].join(",") === preserved;
    }, {el:await ringCanvas.elementHandle(),preserved:geometry.first});
    const ringLegend = ring.getByRole("group", {name:"环形图图例"});
    const finalPositive = ringLegend.getByRole("button", {name:"材料甲",exact:true});
    const zeroSlice = ringLegend.getByRole("button", {name:"材料丁",exact:true});
    assert.equal(await zeroSlice.getAttribute("aria-pressed"), "true", "原始值为零的记录依然可见");
    await finalPositive.press("Space");
    assert.equal(await finalPositive.getAttribute("aria-pressed"), "true",
      "即使零值仍可见，最后一个有面积的环段也不能关闭");
    await page.waitForFunction(({el,preserved}) => {
      const d = Math.min(el.width,el.height) * .30 / Math.sqrt(2);
      return [...el.getContext("2d").getImageData(Math.round(el.width/2-d), Math.round(el.height/2-d),1,1).data].join(",") === preserved;
    }, {el:await ringCanvas.elementHandle(),preserved:geometry.first});
    await zeroSlice.press("Space");
    assert.equal(await zeroSlice.getAttribute("aria-pressed"), "false", "零值仍可手动隐藏");
    await zeroSlice.press("Space");
    assert.equal(await zeroSlice.getAttribute("aria-pressed"), "true", "零值仍可手动恢复");
    await toggle.press("Space");
    assert.equal(await toggle.getAttribute("aria-pressed"), "true", "其他正值仍可手动恢复");
  }
  await page.setViewportSize({width:1360,height:900});
  await page.emulateMedia({colorScheme:null,reducedMotion:null});
  console.log("PASS 比例环：宽浅和窄深各为单环，3:1 比例、悬停原单位、鼠标和键盘点选，减少动效");
  const gap = figure("连续时间缺值");
  const path = gap.locator(".openui-line-chart-line");
  await path.waitFor();
  assert.equal((await path.getAttribute("d")).match(/M/g).length, 2, "缺一个值就留真实断点");
  const scatter = figure("检测散点");
  const point = scatter.locator(".openui-scatter-chart-dot").nth(2);
  await point.waitFor();
  await scatter.evaluate(el => el.scrollIntoView({block:"center"}));
  const offset = await point.boundingBox();
  const x = offset.x + offset.width / 2 - 2, y = offset.y + offset.height / 2 + 1;
  await page.mouse.move(x, y);
  await page.locator(".openui-portal-tooltip").filter({ hasText: /读数/ }).getByText("42", { exact: true }).waitFor();
  await page.mouse.click(x, y);
  await scatter.getByText(/已选：读数.*13.*42/).waitFor();
  const singleReadout = await table("检测散点");
  assert.deepEqual(await singleReadout.getByRole("columnheader").allTextContents(), ["系列", "分钟", "数值"],
    "含独立语义的单系列名称仍保留");
  const pickedPoint = singleReadout.getByRole("button",{name:/13.*42$/});
  assert.equal(await pickedPoint.getAttribute("aria-pressed"),"true","从图上点选也要在明细中显示");
  for (const [name, selector] of [["投入面积", ".openui-area-chart-container"], ["分类柱状", ".plot svg"]]) {
    await figure(name).locator(selector).waitFor();
  }

  const boxPlot = figure("两处养护分布").locator(".plot");
  await boxPlot.scrollIntoViewIfNeeded();
  const boxBounds = await boxPlot.boundingBox();
  assert(boxBounds);
  // The second box [2,2,4,7,10] spans the middle of its band at 4 minutes.
  await page.mouse.move(boxBounds.x + boxBounds.width * .75, boxBounds.y + boxBounds.height * .52);
  const boxTip = figure("两处养护分布").getByText("中位数 4 分钟", { exact: false }).first();
  await boxTip.waitFor();
  await figure("两处养护分布").getByText("中间 50%：2 分钟 – 7 分钟", { exact: false }).first().waitFor();
  await figure("两处养护分布").getByText("下须 2 分钟 · 上须 10 分钟", { exact: false }).first().waitFor();
  await page.mouse.move(4, 4);
  const box = await table("两处养护分布");
  await box.getByRole("columnheader", { name: "中位数（分钟）" }).waitFor();
  await box.getByRole("button", { name: /乙区 · 中位数（分钟） 4/ }).click();
  await figure("两处养护分布").getByText(/已选：乙区 · 中位数 4 分钟/).waitFor();

  const funnel = await table("订单阶段转化");
  await funnel.getByRole("button", { name: /支付.*0/ }).click();
  await figure("订单阶段转化").getByText(/已选：支付 · 0 单/).waitFor();

  const profitBridge = figure("利润桥接");
  for (const [width, scheme] of [[390, "dark"], [1360, "light"]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const ending = profitBridge.getByText("期末累计 1 万元", { exact: true });
    await ending.scrollIntoViewIfNeeded();
    const meta = await ending.boundingBox(), plot = await profitBridge.locator(".plot").boundingBox();
    assert(meta && plot && meta.y + meta.height <= plot.y, "先看到期末累计，再读增减步骤");
    assert(meta.x + meta.width <= width, "期末累计不应横向溢出");
    assert.equal(await profitBridge.getByRole("table").count(), 0, "无需打开明细可见期末数");
  }
  await page.emulateMedia({ colorScheme: null });
  const waterfall = await table("利润桥接");
  assert.deepEqual(await waterfall.getByRole("row").evaluateAll((rows) =>
    rows.slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))), [
    ["期初", "—", "0.1"], ["增收", "0.2", "0.3"], ["冲销", "-1.3", "-1"], ["持平", "0", "-1"], ["结转", "2", "1"],
  ], "累计按十进制样本计算，跨零和小数保持准确");
  assert.equal(await waterfall.getByRole("row",{name:/期初/}).getByRole("button").count(),1);
  await waterfall.getByRole("button", {name:/期初 · 累计值/}).click();
  await figure("利润桥接").getByText(/已选：期初 · 起点 0.1 万元/).waitFor();
  const cumulative = waterfall.getByRole("button", { name: /冲销 · 累计值（万元） -1/ });
  await cumulative.click();
  assert.equal(await cumulative.getAttribute("aria-pressed"),"true");
  assert.equal(await waterfall.getByRole("button", { name: /冲销 · 变化量/ }).getAttribute("aria-pressed"),"false");
  await figure("利润桥接").getByText(/已选：冲销 · 累计 -1 万元/).waitFor();

  const sankey = await table("物流流向");
  await sankey.getByRole("button", { name: /分拨 · 终点.*15/ }).click();
  await figure("物流流向").getByText(/已选：分拨 → 终点 · 15 吨/).waitFor();
  assert.equal(await figure("循环的流量图不展示").count(), 0, "循环链接不允许传入桑基渲染器");

  const relation = await table("协作关系");
  await relation.getByRole("button", { name: /丙队 · 甲队.*7/ }).click();
  await figure("协作关系").getByText(/已选：丙队 → 甲队 · 7 次/).waitFor();

  const treemap = await table("费用层级");
  await treemap.getByRole("button", { name: /工程 · 费用（万元） 0.3/ }).click();
  await figure("费用层级").getByText(/已选：工程 · 0.3 万元/).waitFor();
  await treemap.getByRole("button", { name: /运营 \/ 材料.*2/ }).click();
  await figure("费用层级").getByText(/已选：运营 \/ 材料 · 2 万元/).waitFor();

  assert.equal(await treemap.getByRole("button", {name:/运营 \/ 材料.*2/}).getAttribute("aria-pressed"),"true");
  assert.equal(await treemap.getByRole("button", {name:/工程 · 费用（万元） 0.3/}).getAttribute("aria-pressed"),"false");
  if (process.env.YUNYI_AUDIT_CHART_SCREENSHOT) {
    await figure("利润桥接").evaluate(el => el.scrollIntoView({block:"center"}));
    await page.screenshot({path:process.env.YUNYI_AUDIT_CHART_SCREENSHOT});
  }

  const contrast = await page.evaluateHandle(() => {
    // Capture ECharts' actual glyph fill and the pixels behind it, after composition.
    const proto = CanvasRenderingContext2D.prototype;
    const fill = proto.fillText;
    const values = [];
    const boundaryPaints = [];
    const waterfallPaints = [];
    const relationPaints = [];
    const boundaries = new Set(["1.1", "2.175", "3.25", "4.325", "5.4"]);
    const targets = new Set(["工程", "运营", "人工", "材料", "服务", "起点", "分拨", "终点"]);
    const relLum = (r, g, b) => [r,g,b].reduce((sum, channel, i) => {
      const f = channel / 255;
      return sum + [0.2126,0.7152,0.0722][i] * (f <= 0.04045 ? f / 12.92 : ((f + 0.055) / 1.055) ** 2.4);
    }, 0);
    proto.fillText = function(text, x, y, ...extra) {
      const kind = this.canvas.closest("[data-chart-kind]")?.dataset.chartKind;
      if (kind === "histogram" && boundaries.has(text) && this.canvas.closest("figure").ariaLabel === "签收耗时分布") {
        const at = this.getTransform().transformPoint({x,y});
        boundaryPaints.push({text, x: at.x, y: at.y, canvasWidth: this.canvas.width});
      }
      if (kind === "relation" && this.canvas.closest("figure").ariaLabel === "协作关系") {
        const at = this.getTransform().transformPoint({x,y});
        relationPaints.push({text, x: at.x, y: at.y, width: this.canvas.width, height: this.canvas.height});
      }
      if (kind === "waterfall" && /^[+-]/.test(text)) {
        const at = this.getTransform().transformPoint({x,y});
        waterfallPaints.push({text, x: at.x, y: at.y, width: this.canvas.width});
      }
      if ((kind === "treemap" || kind === "sankey") && targets.has(text)) {
        const at = this.getTransform().transformPoint({x,y});
        const pixel = this.getImageData(Math.floor(at.x), Math.floor(at.y), 1, 1).data;
        const hex = typeof this.fillStyle === "string" ? /^#([0-9a-f]{6})$/i.exec(this.fillStyle) : null;
        if (pixel[3] === 255 && hex) {
          const ink = relLum(...hex[1].match(/../g).map(ch => parseInt(ch,16)));
          const ground = relLum(...pixel);
          values.push({text, kind, contrast:(Math.max(ink,ground)+.05)/(Math.min(ink,ground)+.05)});
        }
      }
      return fill.call(this, text, x, y, ...extra);
    };
    return { values, boundaryPaints, waterfallPaints, relationPaints, restore: () => { proto.fillText = fill; } };
  });
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  for (const [width, colorScheme] of [[390, "dark"], [1360, "light"]]) {
    await contrast.evaluate(probe => { probe.values.length = 0; probe.boundaryPaints.length = 0; probe.waterfallPaints.length = 0; probe.relationPaints.length = 0; });
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({colorScheme});
    const canvasReady = await page.waitForFunction(probe =>
      probe.values.some(({kind, text}) => kind === "sankey" && text === "分拨")
      && probe.values.some(({kind, text}) => kind === "treemap" && text === "服务")
      && probe.boundaryPaints.some(({text}) => text === "1.1")
      && probe.boundaryPaints.some(({text}) => text === "5.4")
      && probe.waterfallPaints.some(({text}) => text === "+0.2")
      && probe.waterfallPaints.some(({text}) => text === "-1.3")
      && probe.waterfallPaints.some(({text}) => text === "+2")
      && ["甲队", "乙队", "丙队"].every(name => probe.relationPaints.some(({text}) => text === name)), contrast);
    const graphLabels = await contrast.evaluate(probe =>
      ["甲队", "乙队", "丙队"].map(name => probe.relationPaints.findLast(({text}) => text === name)));
    const [lower, leftOfCenter, upper] = graphLabels;
    assert(lower.y > lower.height * .78 && leftOfCenter.x < leftOfCenter.width * .33
      && upper.y < upper.height * .22, `节点文字朝外，避开圆内箭头：${JSON.stringify(graphLabels)}`);
    assert(graphLabels.every(({x, y, width, height}) => x >= 10 && x <= width-10 && y >= 8 && y <= height-8),
      `关系标签在画布内：${JSON.stringify(graphLabels)}`);
    const bridge = await contrast.evaluate(probe => probe.waterfallPaints);
    const changes = ["+0.2", "-1.3", "+2"].map(word => bridge.findLast(({text}) => word === text));
    assert(changes.every(({x,y,width}, i) => x > 12 && x < width - 12 && y > 10
      && (i === 0 || x > changes[i-1].x)), `有符号原值在各阶段上方且未出画布：${JSON.stringify(changes)}`);
    assert(!bridge.some(({text}) => text === "+0.1" || text === "+0"), "首柱无增号，持平不标为增加");
    const edges = await contrast.evaluate(probe => probe.boundaryPaints);
    const ticks = ["1.1", "2.175", "3.25", "4.325", "5.4"].map(word => edges.findLast(({text}) => word === text));
    assert(ticks.every(tick => tick), `${colorScheme} 五个分箱边界都实画：${JSON.stringify(edges)}`);
    assert(ticks[0].x > 14 && ticks.at(-1).x < ticks.at(-1).canvasWidth - 8, "边界标签在画布内");
    assert(ticks.every((tick,i) => tick.y === ticks[0].y && (i === 0 || tick.x > ticks[i - 1].x)), "同轴从左至右");

    await canvasReady.dispose();
    const paints = await contrast.evaluate(probe => probe.values);
    for (const [kind, words] of [["treemap", ["运营", "服务", "材料"]], ["sankey", ["分拨", "终点"]]]) {
      for (const word of words) {
        const latest = paints.filter(p => p.kind === kind && p.text === word).at(-1);
        assert(latest?.contrast >= 4.5, `${colorScheme} ${kind} ${word} 字色对实际填充：${JSON.stringify(latest ?? paints)}`);
      }
    }
    if (evidence) {
      for (const name of ["费用层级", "物流流向", "签收耗时分布", "利润桥接"]) {
        await figure(name).locator(".plot").screenshot({path:join(evidence,`${name}-${colorScheme}.png`)});
      }
    }
  }
  await contrast.evaluate(probe => probe.restore());
  await contrast.dispose();
  await page.emulateMedia({colorScheme:null});
  console.log("PASS 浅色和深色：树图与桑基实际画布字色对底色至少 4.5:1");

  for (const [width, colorScheme] of [[390, "dark"], [1360, "light"]]) {
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({colorScheme});
    const mixedPlot = figure("预估与实测").locator(".plot");
    const mixedCanvas = mixedPlot.locator("canvas");
    await mixedPlot.scrollIntoViewIfNeeded();
    const paint = await page.waitForFunction(el => {
      const ctx = el.getContext("2d");
      const {width, height} = el;
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const probe = document.createElement("span");
      probe.style.color = "var(--ink)";
      el.parentNode.append(probe);
      const ink = getComputedStyle(probe).color.match(/\d+/g).map(Number);
      probe.remove();
      const points = [[], []];
      const at = (x,y) => 4 * (y * width + x);
      // Measure inside the current grid, excluding the legend below and allowing high data points near the top.
      const scale = height / el.getBoundingClientRect().height;
      for (let y = Math.floor(10 * scale); y < height - 58 * scale; y++) {
        for (let x = 0; x < width; x++) {
          const i = at(x,y);
          if (pixels[i+3] !== 255 || !ink.every((c,k) => pixels[i+k] === c)) continue;
          if (x > width * .12 && x < width * .32) points[0].push([x,y]);
          if (x > width * .74 && x < width * .91) points[1].push([x,y]);
        }
      }
      if (points.some(group => group.length < 6)) return false;
      const centers = points.map(group => {
        const center = group.reduce(([x,y], [a,b]) => [x+a,y+b], [0,0]).map(n => Math.round(n / group.length));
        return center;
      });
      const grounds = centers.map(([x,y]) => [...pixels.slice(at(x+8,y+7), at(x+8,y+7)+4)]);
      const lum = ([r,g,b]) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
      function linear(c) { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }
      probe.style.color = "var(--canvas)";
      el.parentNode.append(probe);
      const pageRgb = getComputedStyle(probe).color.match(/\d+/g).map(Number);
      probe.remove();
      const ratios = grounds.map((pixel) => {
        const a = pixel[3] / 255;
        const ground = lum(pageRgb.map((value,i) => a * pixel[i] + (1-a) * value));
        const foreground = lum(ink);
        return (Math.max(ground,foreground) + .05) / (Math.min(ground,foreground) + .05);
      });
      return { centers, grounds, ratios, width, height };
    }, await mixedCanvas.elementHandle());
    const mark = await paint.jsonValue();
    await paint.dispose();
    assert(mark.grounds[0][3] > 250 && mark.grounds[1][3] < 20, `目标点须一个压在柱上、一个在背景上：${JSON.stringify(mark)}`);
    assert(mark.ratios.every(ratio => ratio >= 3), `${colorScheme} 柱上和柱外的图形对比都至少 3:1：${JSON.stringify(mark)}`);
    const box = await mixedCanvas.boundingBox();
    await mixedCanvas.click({position:{x:mark.centers[0][0] * box.width / mark.width, y:mark.centers[0][1] * box.height / mark.height}});
    await figure("预估与实测").getByText(/已选：预估.*甲日.*4 吨/).waitFor();
    await page.mouse.move(0, 0);
    if (evidence) await mixedPlot.screenshot({path:join(evidence,`预估与实测-${colorScheme}.png`)});
    for (const [title, ratios] of [["签收阶段转化", [1,.9,.8,.75]], ["订单阶段转化", [1,.4,.1,0]]]) {
      const plot = figure(title).locator(".plot");
      const canvas = plot.locator("canvas");
      await canvas.waitFor();
      await page.waitForFunction(el => el.getContext("2d").getImageData(
        Math.floor(el.width * .52), Math.floor(el.height / 8 + 6), 1, 1).data[3] > 240, await canvas.elementHandle());
      const bands = await canvas.evaluate(el => {
        const gutter = Math.round(8 * el.width / el.clientWidth);
        const ctx = el.getContext("2d");
        return Array.from({length:4}, (_, i) => {
          const y = Math.round(gutter + (el.height - 2 * gutter) * (i + .5) / 4);
          let width = Infinity;
          for (const dy of [-7, 0, 7]) {
            const pixels = ctx.getImageData(Math.floor(el.width * .29), y + dy, Math.ceil(el.width * .46), 1).data;
            const filled = pixels.filter((value, j) => j % 4 === 3 && value > 240).length;
            width = Math.min(width, filled);
          }
          return width;
        });
      });
      assert(bands[0] > 100, JSON.stringify(bands));
      for (let i=0; i<4; i++) {
        assert(Math.abs(bands[i] / bands[0] - ratios[i]) < .025, `${title} ${colorScheme}第${i+1}阶段 ${JSON.stringify(bands)}`);
      }
      if (title === "签收阶段转化") {
        const rect = await canvas.boundingBox();
        const hit = { x: Math.floor(rect.width * .52), y: Math.floor(8 + (rect.height - 16) * .875) };
        await canvas.hover({position:hit});
        await plot.getByText("已签收 · 90 单", {exact:true}).waitFor();
        await canvas.click({position:hit});
        await figure(title).getByText("已选：已签收 · 90 单", {exact:true}).waitFor();
      }
      if (evidence) await plot.screenshot({path:join(evidence,`${title}-${colorScheme}.png`)});
    }
  }
  await page.setViewportSize({width:1360,height:900});
  await page.emulateMedia({colorScheme:null});
  console.log("PASS 柱线图浅色与深色：柱上及柱外数据点对比至少 3:1，点选保持原数");
  console.log("PASS 漏斗浅色与深色：正数宽度同比例、实际零值空带、工具提示及选中原数");

  const annual = figure("四十年年度观测");
  const tickLabels = annual.locator(".annual-chart-ticks [data-year]");
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await annual.locator("canvas").waitFor();
    assert.equal(await tickLabels.first().textContent(), "1986");
    assert.equal(await tickLabels.last().textContent(), "2025");
    assert(await tickLabels.evaluateAll(nodes => {
      const rect = nodes[0].closest(".annual-chart").getBoundingClientRect();
      const boxes = nodes.map(e => e.getBoundingClientRect());
      return boxes.every((box, i) => box.left >= rect.left && box.right <= rect.right
        && (!i || boxes[i-1].right < box.left));
    }), "整年折线须减少刻度而不截断首尾年份");
  }
  const annualData = await table("四十年年度观测");
  await annualData.getByRole("row", { name: /1998/ }).getByRole("cell", { name: "—" }).waitFor();
  await annualData.getByRole("button", { name: /2025.*350/ }).click();
  await annual.getByText(/已选：年度值.*2025.*350 次/).waitFor();
  console.log("PASS 聊天内四十年折线：宽窄首尾刻度、真实缺值和原数据明细");

  await input.fill("再对照甲乙两班在同一时长下的读数。");
  await input.press("Enter");
  const dual = page.getByRole("figure",{name:"两班检测",exact:true});
  await dual.getByLabel("图表选项",{exact:true}).click();
  await dual.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const dualReadout = dual.getByRole("table",{name:"图表数据",exact:true});
  assert.deepEqual(await dualReadout.getByRole("columnheader").allTextContents(), ["系列", "时长（分钟）", "读数（次）"]);
  assert.deepEqual(await dualReadout.locator("tbody tr").evaluateAll(rows => rows.map(row =>
    Array.from(row.cells, cell => cell.textContent.trim()))), [["甲班","1","8"],["甲班","3","—"],["乙班","1","11"],["乙班","3","16"]]);
  const firstSeriesDatum = dualReadout.getByRole("button",{name:/^选择 甲班 · 1 · 读数（次） 8$/});
  const secondSeriesDatum = dualReadout.getByRole("button",{name:/^选择 乙班 · 1 · 读数（次） 11$/});
  await secondSeriesDatum.press("Enter");
  await dual.getByText(/已选：乙班.*1.*11/).waitFor();
  assert.equal(await secondSeriesDatum.getAttribute("aria-pressed"),"true",
    "同一横轴读数选中了乙班，数据明细应标记乙班，不能把选中状态藏在图表下方");
  assert.equal(await firstSeriesDatum.getAttribute("aria-pressed"),"false");
  assert.equal(await secondSeriesDatum.locator("xpath=ancestor::tr").getAttribute("data-selected"),"true");
  assert.equal(await firstSeriesDatum.locator("xpath=ancestor::tr").getAttribute("data-selected"),null);
  await firstSeriesDatum.press("Enter");
  await dual.getByText(/已选：甲班.*1.*8/).waitFor();
  assert.equal(await firstSeriesDatum.getAttribute("aria-pressed"),"true");
  assert.equal(await secondSeriesDatum.getAttribute("aria-pressed"),"false");
  const selectedRow = firstSeriesDatum.locator("xpath=ancestor::tr").getByRole("cell").first();
  const unselectedRow = secondSeriesDatum.locator("xpath=ancestor::tr").getByRole("cell").first();
  const selectedPaint = await selectedRow.evaluate(el => getComputedStyle(el).backgroundColor);
  const unselectedPaint = await unselectedRow.evaluate(el => getComputedStyle(el).backgroundColor);
  assert.notEqual(selectedPaint, unselectedPaint, "选中的明细行需要可见标记");
  console.log("PASS 同一横轴多个系列：明细可见地标记精确到系列的选中项");
  await page.evaluate(() => {
    const fill = CanvasRenderingContext2D.prototype.fillText;
    window.HistogramPaintedIntervals = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.closest('figure[aria-label="循环小数分界"]')) {
        window.HistogramPaintedIntervals.add(text);
      }
      return fill.call(this, text, ...args);
    };
  });
  await input.fill("显示三个区间的样本频数。");
  await input.press("Enter");
  const recurringFigure = page.getByRole("figure", {name: "循环小数分界", exact: true});
  await recurringFigure.getByLabel("图表选项", {exact: true}).click();
  await page.getByRole("menuitemcheckbox", {name: "查看数据", exact: true}).click();
  const recurring = recurringFigure.getByRole("table", {name: "图表数据", exact: true});
  assert.deepEqual(await recurring.getByRole("row").evaluateAll(rows =>
    rows.slice(1).map(row => [...row.querySelectorAll("td")].map(cell => cell.textContent))), [
    ["[0, 1/3)", "3"], ["[1/3, 2/3)", "0"], ["[2/3, 1]", "1"],
  ], "循环小数边界不能舍入为被分到左箱的真实样本");
  await recurring.getByRole("button", { name: /1\/3.*3$/ }).first().press("Enter");
  await recurringFigure.getByText("已选：[0, 1/3) · 3 单", { exact: true }).waitFor();
  const recurringCanvas = recurringFigure.locator(".plot canvas").first();
  await recurringCanvas.waitFor();
  const bounds = await recurringCanvas.boundingBox();
  await recurringCanvas.hover({position: {x: bounds.width / 5, y: bounds.height / 2}});
  await page.waitForFunction(() => window.HistogramPaintedIntervals.has("[0, 1/3)"));
  console.log("PASS 直方图循环小数箱线分界：读取、悬浮和选中显示同一个精确区间");

  await input.fill("用矩形树图展示相同预算明细的两种层级。");
  await input.press("Enter");
  const budget = page.getByRole("figure", {name: "对照层级预算", exact: true});
  await budget.getByLabel("图表选项", {exact: true}).click();
  await page.getByRole("menuitemcheckbox", {name: "查看数据", exact: true}).click();
  const budgetData = budget.getByRole("table", {name: "图表数据", exact: true});
  const budgets = Object.fromEntries(await budgetData.locator("tbody tr").evaluateAll(rows =>
    rows.map(row => Array.from(row.cells, cell => cell.textContent.trim()))));
  assert.equal(budgets["扁平总计"], "9000000000000001");
  assert.equal(budgets["分层总计"], budgets["扁平总计"], "相同原值不能因增加层级丢掉总额");
  assert.equal(budgets["分层总计 / 小计 / 补差甲"], "0.5");
  await budgetData.getByRole("button", {name: /^选择 分层总计.*9000000000000001$/}).press("Enter");
  await budget.getByText("已选：分层总计 · 9000000000000001 元", {exact: true}).waitFor();
  console.log("PASS 矩形树保留逐层原始费用和总额，相同叶子不受分组层级影响");

  console.log("PASS 真实核心统计面板：不等距折线、组合图、直方图精确计数、热力图缺失、饼/环、箱线、漏斗、瀑布、桑基、关系和矩形树图；数据和选择带单位");
}

module.exports = { statistics };
