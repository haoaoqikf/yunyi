const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function workbench(page, { data, request, restart, holdResponse }) {
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const work = page.getByRole("region", { name: "数据分析工作空间", exact: true });
  const controls = work.getByRole("region", { name: "数据筛选", exact: true });
  const filter = work.getByRole("button", { name: "筛选", exact: true });
  const progress = page.getByRole("complementary", { name: "任务进度", exact: true });
  const raw = page.getByRole("region", { name: "原始数据", exact: true });
  const rawButton = work.getByRole("button", { name: "查看原始数据", exact: true });
  const table = page.getByRole("table", { name: "原始数据", exact: true });
  const history = page.locator(".thread");
  const send = async text => { await editor.fill(text); await editor.press("Enter"); };
  const benches = async () => {
    const { error, result } = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(error, undefined);
    return result.workbenches;
  };
  const snapshot = async () => (await benches())[0];
  const wait = async fn => {
    for (let i = 0; i < 150; i++) {
      const outcome = await fn();
      if (outcome) return outcome;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error("未观察到预期的工作空间状态");
  };
  const gdp = "NY.GDP.PCAP.KD", gni = "NY.GNP.PCAP.KD";
  const marker = (metric, country, suffix) => path.join(data, `${metric}-${country}.${suffix}`);
  const release = (metric, country) => fs.writeFileSync(marker(metric, country, "release"), "");
  const initialText = "比较过去40年中国、日本、韩国的人均 GDP";
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("一句话说明你是谁");
  await page.getByText("普通问题留在对话里。", { exact: true }).waitFor();
  assert.equal(await work.count(), 0);
  await send(initialText);
  await work.waitFor();
  assert.equal(await history.isVisible(), false);
  assert(await editor.isVisible());
  assert.equal(await raw.count(), 0);
  const goal = page.locator(".workspace-objective button");
  await goal.getByText("中国、日本、韩国 · 人均 GDP", { exact: true }).waitFor();
  await goal.click();
  await page.locator(".workspace-objective-detail").getByText(initialText, { exact: true }).waitFor();
  await goal.click();
  const first = await snapshot();
  assert.equal(first.objective, initialText);
  await wait(() => ["CHN", "JPN", "KOR"].every(c => fs.existsSync(marker(gdp, c, "requested"))));
  await work.getByText("已收到 0 / 3 个国家的数据", { exact: true }).waitFor();
  release(gdp, "CHN");
  const trend = work.getByRole("group", { name: "人均国内生产总值趋势" });
  await trend.locator("canvas").waitFor();
  await progress.getByText("已取回 1 / 3 个序列", { exact: true }).waitFor();
  if (process.env.YUNYI_VERIFY_LINKED_YEARS === "1") {
    release(gdp, "JPN"); release(gdp, "KOR");
    await wait(async () => (await snapshot()).phase === "complete");
    await rawButton.click();
    await table.waitFor();
    const readout = work.getByRole("combobox", { name: "读取年份", exact: true });
    const readYear = year => table.getByRole("button", {name:`读取 ${year} 年`, exact:true});
    async function assertYear(year, chineseValue) {
      assert.equal(await readout.inputValue(), year);
      assert.equal(await trend.getAttribute("data-selected-year"), year);
      assert.equal(await readYear(year).getAttribute("aria-pressed"), "true");
      const values = work.locator(".bench-values");
      assert.equal(await values.getAttribute("aria-label"), `${year} 年读数`);
      assert.equal(await values.locator("[data-country=CHN] dd").textContent(), chineseValue);
    }
    await readout.selectOption("2022");
    await assertYear("2022", "12,200");
    assert.equal(await readYear("2021").count(), 0, "缺失年份不可被选作读数");
    // Fixture plot uses 0–4万 and a 10/42/14/10 CSS-pixel grid inset.
    const plot = trend.locator("canvas");
    const { width, height } = await plot.boundingBox();
    await plot.click({position: {
      x: Math.round(10 + (2020 - first.start) / (first.end - first.start) * (width - 52)),
      y: Math.round(14 + (1 - 12000 / 40000) * (height - 24)),
    }});
    await assertYear("2020", "12,000");
    await readYear("2023").focus();
    await readYear("2023").press("Enter");
    await assertYear("2023", "12,300");
    await work.locator(".bench-summary").scrollIntoViewIfNeeded();
    await businessShot(page, "W04", "linked-annual-readouts");

    const originalCanvas = await trend.locator("canvas").elementHandle();
    await page.getByRole("button", {name:"上下阅读",exact:true}).click();
    await assertYear("2023", "12,300");
    assert(await originalCanvas.evaluate(canvas => canvas.isConnected), "上下布局不能重挂趋势");
    await page.setViewportSize({width: 680, height: 900});
    await assertYear("2023", "12,300");
    assert.equal(await work.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, "窄窗不溢出");
    await page.setViewportSize({width: 1440, height: 940});
    await send("打开设置");
    await page.getByRole("main",{name:"设置",exact:true}).waitFor();
    await work.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"返回对话",exact:true}).click();
    await work.waitFor();
    await table.waitFor();
    await assertYear("2023", "12,300");
    assert.equal((await snapshot()).version, first.version, "只改查看年份，不生成新版本");
    console.log("PASS 年度读数：图表、指标、原始表共享选择，忽略缺失数据，重排/窄窗/返回保留选择");
    return;
  }
  // One continuous user flow: keep an actual registered PDF and the pending analysis, switch
  // to chat, and get back to that document without recreating either the file or the task.
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  const pdf = page.getByRole("complementary",{name:"three-pages.pdf 资源面板",exact:true});
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await page.getByRole("button",{name:/three-pages\.pdf/}).click();
  await pdf.getByText("1 / 3",{exact:true}).waitFor();
  const nextPage = pdf.getByRole("button",{name:"下一页",exact:true});
  await nextPage.click();
  await nextPage.click();
  await pdf.getByText("3 / 3",{exact:true}).waitFor();
  // Opening a system view is a temporary detour, not closing the source evidence.

  await editor.waitFor();
  await send("打开设置");
  const preferences = page.getByRole("main",{name:"设置",exact:true});
  await preferences.getByRole("heading",{name:"设置",exact:true}).waitFor();
  await pdf.waitFor({state:"hidden"});
  assert.equal(await page.getByRole("separator",{name:"调整对话与预览宽度"}).count(), 0);
  assert(!await page.locator(".layout").evaluate(node => node.dataset.contentMode !== "inline"));
  await preferences.getByRole("combobox",{name:"外观",exact:true}).selectOption("dark");
  await page.waitForFunction(() => document.activeElement?.closest("#preferences"));
  assert.equal(await page.locator("html").getAttribute("data-appearance"), "dark");
  await businessShot(page, "S01", "settings-with-reading-paused");
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  await pdf.getByText("3 / 3",{exact:true}).waitFor();
  await businessShot(page, "W03", "full-width-reading-returned-from-settings");

  assert(await pdf.isVisible());
  await page.getByRole("button",{name:"设置",exact:true}).click();
  await preferences.getByRole("heading",{name:"设置",exact:true}).waitFor();
  await preferences.getByRole("combobox",{name:"外观",exact:true}).selectOption("system");
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  await pdf.getByText("3 / 3",{exact:true}).waitFor();
  console.log("PASS 设置不吃掉预览：自然语言打开，外观切换后仍回到第 3 页");
  await send("继续当前分析");
  await work.waitFor();
  await editor.fill("跨现场暂存草稿");
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  await pdf.waitFor({state:"hidden"});
  assert.equal(await editor.inputValue(),"跨现场暂存草稿");
  await send("聊聊周末安排");
  const answer = page.getByRole("region", {name:"当前回答", exact:true})
    .locator('article[data-author="assistant"][data-status="完成"]').filter({hasText:"闲聊不改变所在分析。"}).last();
  await answer.locator(".body").first().waitFor();
  assert((await answer.locator(".body").first().innerText()).trim(), "闲聊正常答复");
  assert.equal((await snapshot()).id, first.id, "闲聊没有更换活跃分析");
  await send("继续当前分析");
  await work.waitFor();
  assert.equal((await snapshot()).id,first.id);
  await businessShot(page,"W04","analysis-restored");
  await rawButton.click();
  await raw.waitFor();
  await table.getByRole("columnheader", { name: "日本" }).waitFor();
  assert.equal(await page.getByRole("separator").count(),0);
  assert(await table.evaluate(element => {
    const year = element.querySelector("tbody th[scope=row]");
    const missing = element.querySelector("td[data-missing]");
    const value = element.querySelector("td:not([data-missing])");
    return year && missing && value
      && getComputedStyle(year).backgroundColor === "rgba(0, 0, 0, 0)"
      && getComputedStyle(year).fontWeight === "500"
      && getComputedStyle(missing).color !== getComputedStyle(value).color
      && missing.textContent === "—" && value.textContent === "12300";
  }), "年份退回行标签的权重；缺数不吞掉；原始值不改");
  const plotFits = () => page.waitForFunction(() => {
    const panel = document.querySelector(".bench-panel");
    const canvas = panel?.querySelector("canvas");
    const tick = panel?.querySelector('.annual-chart-ticks [data-edge="end"]');
    if (!panel || !canvas || !tick) return false;
    const right = panel.getBoundingClientRect().right;
    return canvas.getBoundingClientRect().right <= right && tick.getBoundingClientRect().right <= right;
  });
  await plotFits();
  await progress.locator(`[data-task-key="analysis-${first.id}"][data-task-version="${first.version}"]`).waitFor();
  await businessShot(page, "W04", "workspace-comparison");
  await page.setViewportSize({ width: 1200, height: 900 });
  await plotFits();
  const readout = work.getByRole("combobox", { name: "读取年份", exact: true });
  await readout.selectOption("2022");
  assert.equal(await readout.inputValue(), "2022");
  assert(await work.getByText("12,200", { exact: true }).first().isVisible());
  await plotFits();
  await businessShot(page, "W04", "workspace-comparison-compact");
  await readout.selectOption("2023");
  await page.setViewportSize({ width: 1440, height: 940 });
  await plotFits();
  await editor.fill("暂存草稿");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await history.waitFor();
  await raw.waitFor({state:"hidden"});
  release(gdp, "JPN");
  await wait(async () => Object.hasOwn((await snapshot()).series, "JPN"));
  assert(await history.isVisible(), "后台数据更新不抢回分析");
  assert(!(await raw.isVisible()));
  assert.equal(await editor.inputValue(), "暂存草稿");
  await page.getByRole("button", { name: "继续工作", exact: true }).click();
  await work.waitFor();
  await raw.waitFor();
  await table.getByRole("columnheader",{name:"日本"}).waitFor();
  assert.equal(await editor.inputValue(), "暂存草稿");
  assert.equal((await snapshot()).version, first.version);
  console.log("PASS 工作现场切换：回到同一分析版本、原始数据对照和草稿");
  await work.getByRole("button", { name: "收起原始数据", exact: true }).click();
  await raw.waitFor({ state: "hidden" });
  assert(await work.isVisible());
  const originalChart = await trend.locator("canvas").elementHandle();
  const resultPair = work.locator(".content-comparison");
  await page.getByRole("button", {name:"并排对照",exact:true}).click();
  await raw.waitFor();
  assert.equal(await resultPair.getAttribute("data-arrangement"), "compare");
  await page.getByRole("button", {name:"上下阅读",exact:true}).click();
  assert.equal(await resultPair.getAttribute("data-arrangement"), "flow");
  assert(await originalChart.evaluate(el => el.isConnected), "重排不能重挂 GDP 图表");
  assert.equal((await snapshot()).version, first.version, "只重排不生成数据版本");
  await page.getByRole("button", {name:"并排对照",exact:true}).click();
  await work.getByRole("button", {name:"收起原始数据",exact:true}).click();
  await raw.waitFor({state:"hidden"});
  console.log("PASS GDP 工作台复用同一排列契约及图表实例");
  const range20 = work.getByRole("button", { name: "20 年", exact: true });
  await range20.click();
  await wait(async () => { const b = await snapshot(); return b.end - b.start === 19; });
  await filter.click();
  await controls.getByRole("spinbutton", { name: "起始年份" }).fill("2010");
  await controls.getByRole("spinbutton", { name: "结束年份" }).fill("2022");
  await controls.getByRole("button", { name: "应用年份" }).click();
  await work.getByText("2010–2022 · 2015 年不变美元", { exact: true }).waitFor();
  await controls.getByRole("spinbutton", { name: "起始年份" }).press("Escape");
  await rawButton.click();
  await send("换成人均国民收入，把日本去掉");
  await work.getByRole("heading", { name: "人均国民总收入", exact: true }).waitFor();
  await table.getByRole("columnheader", { name: "日本" }).waitFor({ state: "detached" });
  const changed = await snapshot();
  assert.equal(changed.id, first.id);
  assert.deepEqual(changed.countries, ["CHN", "KOR"]);
  assert.equal(await work.getAttribute("data-task-version"), String(changed.version));
  assert.equal(await raw.getByRole("region", { name: "原始数据滚动区" }).getAttribute("data-task-version"), String(changed.version));
  await wait(() => fs.existsSync(marker(gni, "CHN", "requested")));
  release(gdp, "JPN"); release(gdp, "KOR");
  release(gni, "CHN"); release(gni, "KOR");
  await wait(async () => (await snapshot()).phase === "complete");
  await progress.waitFor({ state: "detached" });
  await goal.getByText("中国、韩国 · 人均国民总收入", { exact: true }).waitFor();
  assert.equal(await table.getByRole("columnheader", { name: "日本" }).count(), 0);
  await businessShot(page, "W04", "workspace-ready-with-original-data");
  await work.getByRole("button", { name: "收起原始数据" }).click();
  await work.getByText("数据已更新", { exact: true }).waitFor();
  const gaps = work.getByText("有些年份没有数据，曲线不会跨过缺口连线。", { exact: true });
  await gaps.waitFor();
  const firstChart = work.getByRole("group", { name: "人均国民总收入趋势" });
  const [gapBox, graphBox] = await Promise.all([gaps.boundingBox(), firstChart.boundingBox()]);
  assert(gapBox && graphBox && gapBox.y + gapBox.height <= graphBox.y, "缺值说明必须先于趋势");
  await businessShot(page, "W06", "workspace-settled");
  console.log("PASS 根视图取代消息流；原问题、当前目标、进度、趋势与原始数据来源一致，追问不回滚");

  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await history.waitFor();
  await send("把韩国去掉");
  await wait(async () => (await snapshot()).countries.length === 1);
  assert.equal(await work.count(), 0);
  await send("回到上次那份分析");
  await work.getByRole("heading", { name: "人均国民总收入", exact: true }).waitFor();
  assert.equal(await raw.count(), 0, "主动收起的分栏不会在恢复分析时出现");
  await rawButton.click();
  await raw.waitFor();
  await readout.selectOption("2015");
  await restart();
  await page.reload();
  await work.waitFor();
  await raw.waitFor();
  const restored = await snapshot();
  assert.equal(restored.id, first.id);
  assert.equal(await readout.inputValue(), "2015", "读数年份与原任务一起恢复");
  assert.equal(await raw.getByRole("region", { name: "原始数据滚动区" }).getAttribute("data-task-version"), String(restored.version));
  await work.getByRole("button", { name: "收起原始数据", exact: true }).click();
  await raw.waitFor({ state: "hidden" });
  console.log("PASS 重启恢复同一工作台内的证据，关闭证据不改变分析版本");
  await page.setViewportSize({ width: 390, height: 820 });
  const tickLabels = work.locator(".annual-chart-ticks [data-year]");
  await tickLabels.first().waitFor();
  assert.equal(await tickLabels.first().textContent(), "2010");
  assert.equal(await tickLabels.last().textContent(), "2022");
  assert(await tickLabels.evaluateAll(nodes => {
    const graph = nodes[0].closest(".annual-chart").getBoundingClientRect();
    const boxes = nodes.map(node => node.getBoundingClientRect());
    return boxes.every((box, i) => box.left >= graph.left && box.right <= graph.right
      && (!i || boxes[i - 1].right < box.left));
  }));
  await filter.click();
  await controls.getByRole("checkbox", { name: "中国" }).waitFor();
  await controls.getByRole("checkbox", { name: "中国" }).press("Escape");
  await rawButton.click();
  await table.waitFor();
  assert(await raw.isVisible());
  assert(await page.getByRole("group", {name:"查看内容"}).isVisible());
  assert(await editor.isVisible());
  assert.equal(await page.locator(".layout").getAttribute("data-content-mode"), "expanded");
  await businessShot(page, "W05", "workspace-narrow-data");
  await work.getByRole("button", { name: "收起原始数据" }).click();
  await table.waitFor({ state: "detached" });
  await tickLabels.first().waitFor();
  await gaps.waitFor();
  const [narrowGap, narrowPlot] = await Promise.all([gaps.boundingBox(), firstChart.boundingBox()]);
  assert(narrowGap && narrowPlot && narrowGap.y + narrowGap.height <= narrowPlot.y && narrowGap.width <= 390);
  const narrowTrend = firstChart.locator("canvas");
  await narrowTrend.waitFor();
  await wait(() => narrowTrend.evaluate(canvas => {
    // 这一版隔离数据只有 2010、2015、2020、2022 四个不相邻年度。
    const { width, height } = canvas;
    const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
    let groups = 0;
    let previous = false;
    for (let x = 0; x < width; x++) {
      let ink = false;
      for (let y = 0; y < height; y++) {
        const i = (y * width + x) * 4;
        const [r, g, b, a] = pixels.subarray(i, i + 4);
        if (a > 180 && g > r + 35 && b > r + 80) { ink = true; break; }
      }
      if (ink && !previous) groups++;
      previous = ink;
    }
    return groups === 4;
  }));
  await businessShot(page, "W05", "workspace-narrow-trend");

  await page.setViewportSize({ width: 1440, height: 940 });
  await rawButton.click();
  await raw.waitFor();
  await send("比较 2020 到 2023 年中国和韩国的人均 GDP");
  const second = await wait(async () => { const b = await snapshot(); return b.id !== first.id && b; });
  await work.locator(`[data-workbench-id="${second.id}"]`).waitFor();
  await raw.waitFor({ state: "hidden" });
  assert.deepEqual((await benches()).find(b => b.id === first.id).countries, ["CHN"]);
  const historyDialog = page.getByRole("region", { name: "历史记录", exact: true });
  const search = historyDialog.getByRole("searchbox", { name: "搜索历史", exact: true });
  await send("打开历史");
  await historyDialog.waitFor();
  await search.fill("把日本去掉");
  const initialEntry = historyDialog.getByRole("button", { name: /比较过去40年/ });
  await initialEntry.waitFor();
  assert.equal(await initialEntry.count(), 1);
  await initialEntry.click();
  await historyDialog.getByText("换成人均国民收入，把日本去掉", { exact: true }).waitFor();
  assert.equal((await snapshot()).id, second.id);
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await work.locator(`[data-workbench-id="${second.id}"]`).waitFor();
  await send("找上次的 把日本去掉");
  await initialEntry.click();
  await historyDialog.getByRole("button", { name: "继续这一项", exact: true }).click();
  await work.locator(`[data-workbench-id="${first.id}"]`).waitFor();
  await work.getByRole("heading", { name: "人均国民总收入", exact: true }).waitFor();
  await raw.waitFor();
  await table.getByRole("columnheader", { name: "中国" }).waitFor();
  assert.equal(await table.getByRole("columnheader", { name: "韩国" }).count(), 0);
  assert.deepEqual((await benches()).find(b => b.id === first.id).countries, ["CHN"]);
  await send("打开历史");
  await search.fill("人均");
  await historyDialog.getByRole("region",{name:"最相关结果"}).waitFor();
  assert.equal(await page.getByRole("dialog").count(),0);
  assert(await historyDialog.getByRole("region",{name:"其他结果"}).count());
  await businessShot(page,"W07","ranked-history");
  await send("看看还有哪些任务在跑");
  const quietBoard = page.getByRole("region",{name:"任务",exact:true});
  await quietBoard.getByRole("heading",{name:"没有需要你处理的事"}).waitFor();
  assert.equal(await quietBoard.locator("[data-slot=disclosure][data-state=open]").count(),0);
  await businessShot(page,"T02","task-board-quiet");
  await send("我在盯什么");
  await page.getByRole("region",{name:"后台任务",exact:true}).getByText(/还没有后台任务/).waitFor();
  await quietBoard.waitFor({state:"detached"});
  await page.keyboard.press("Escape");
  await work.locator(`[data-workbench-id="${first.id}"]`).waitFor();
  console.log("PASS 历史按分析合并追问；回看旧内容不改任务，继续读取最新版本");
  console.log("PASS 返回对话不取消任务；重启恢复当前分析；窄窗仍可输入；不同分析不串");
  const thirdPrompt = "比较 2020 到 2023 年中国和日本的人均国民总收入";
  const held = holdResponse(req => req.method === "chat.send" && req.params?.text === thirdPrompt);
  await send(thirdPrompt);
  await held.arrived;
  await send("打开任务面板");
  await quietBoard.getByText(thirdPrompt, {exact:true}).waitFor();
  held.release();
  const interrupted = await wait(async () => { const b = await snapshot(); return b.id !== second.id && b.phase === "loading" && b; });
  await quietBoard.getByText(thirdPrompt, {exact:true}).waitFor();
  assert(!await work.isVisible(), "迟到的分析不能抢占任务页");
  await quietBoard.getByRole("listitem").filter({hasText:thirdPrompt}).getByRole("button", {name:"打开分析"}).click();
  await work.locator(`[data-workbench-id="${interrupted.id}"]`).waitFor();
  await wait(() => fs.existsSync(marker(gni, "JPN", "requested")));
  fs.unlinkSync(marker(gni, "JPN", "requested"));
  await restart({crash:true});
  await work.getByText("上次加载已中断，可手动重新加载", {exact:true}).waitFor();
  const stopped = await snapshot();
  assert.equal(stopped.id, interrupted.id);
  assert.equal(stopped.phase, "interrupted");
  assert.equal(stopped.version, interrupted.version + 1);
  await send("打开任务面板");
  await quietBoard.getByRole("region", {name:"未完成任务"}).getByText(/已中断/).first().waitFor();
  assert(!fs.existsSync(marker(gni, "JPN", "requested")), "核心重启不重发取数");
  console.log("PASS 核心强制退出后分析明确显示中断；任务页可查，不重发旧请求");
}

module.exports = { workbench };
