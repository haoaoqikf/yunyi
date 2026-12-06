const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function workbench(page, { data, request, restart }) {
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const work = page.getByRole("region", { name: "数据分析工作空间", exact: true });
  const controls = work.getByRole("region", { name: "数据筛选", exact: true });
  const filter = work.getByRole("button", { name: "筛选", exact: true });
  const progress = page.getByRole("complementary", { name: "任务进度", exact: true });
  const raw = page.getByRole("complementary", { name: "数据原始记录", exact: true });
  const rawButton = work.getByRole("button", { name: "查看原始数据", exact: true });
  const table = page.getByRole("table", { name: "原始数据", exact: true });
  const history = page.getByRole("region", { name: "连续对话", exact: true });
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
  const goal = page.locator(".workspace-objective summary");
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
  await rawButton.click();
  await raw.waitFor();
  await table.getByRole("columnheader", { name: "日本" }).waitFor();
  const separator = page.getByRole("separator", { name: "调整对话与预览宽度" });
  const before = await separator.boundingBox();
  assert(before);
  await page.mouse.move(before.x + before.width / 2, before.y + 50);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 35, before.y + 50);
  await page.mouse.up();
  const after = await separator.boundingBox();
  assert(after && Math.abs(after.x - before.x - 35) < 3, "任务进度栏不应导致分隔线跳动");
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
  await businessShot(page, "W04", "workspace-three-regions");
  await editor.fill("暂存草稿");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await history.waitFor();
  await raw.waitFor({state:"hidden"});
  assert.equal(await editor.inputValue(), "暂存草稿");
  await page.getByRole("button", { name: "继续工作", exact: true }).click();
  await work.waitFor();
  await raw.waitFor();
  await table.getByRole("columnheader",{name:"日本"}).waitFor();
  assert.equal(await editor.inputValue(), "暂存草稿");
  assert.equal((await snapshot()).version, first.version);
  console.log("PASS 工作现场切换：回到同一分析版本、原始数据分栏和草稿");
  await raw.getByRole("button", { name: "关闭", exact: true }).click();
  await raw.waitFor({ state: "detached" });
  assert(await work.isVisible());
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
  await businessShot(page, "W06", "workspace-settled");
  console.log("PASS 根视图取代消息流；原问题、当前目标、进度、趋势与原始数据来源一致，追问不回滚");

  const card = page.locator(`button[data-preview-trigger="workbench-${first.id}"]`).first();
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await history.waitFor();
  await send("把韩国去掉");
  await wait(async () => (await snapshot()).countries.length === 1);
  assert.equal(await work.count(), 0);
  await card.click();
  await work.getByRole("heading", { name: "人均国民总收入", exact: true }).waitFor();
  await restart();
  await page.reload();
  await work.waitFor();
  assert.equal((await snapshot()).id, first.id);
  assert.equal(await raw.count(), 0);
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
  assert.equal(await raw.count(), 0);
  assert(await editor.isVisible());
  assert.equal(await page.locator(".layout").getAttribute("data-preview-layout"), "closed");
  await businessShot(page, "W05", "workspace-narrow-data");
  await work.getByRole("button", { name: "收起原始数据" }).click();
  await table.waitFor({ state: "detached" });
  await tickLabels.first().waitFor();
  const narrowTrend = work.getByRole("group", { name: "人均国民总收入趋势" }).locator("canvas");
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
  await send("比较 2020 到 2023 年中国和韩国的人均 GDP");
  const second = await wait(async () => { const b = await snapshot(); return b.id !== first.id && b; });
  await work.locator(`[data-workbench-id="${second.id}"]`).waitFor();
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
  await historyDialog.getByRole("button", { name: "继续此分析", exact: true }).click();
  await work.locator(`[data-workbench-id="${first.id}"]`).waitFor();
  await work.getByRole("heading", { name: "人均国民总收入", exact: true }).waitFor();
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
  assert.equal(await quietBoard.locator("details[open]").count(),0);
  await businessShot(page,"T02","task-board-quiet");
  await send("我在盯什么");
  await quietBoard.locator("details[open]").getByText("没有持续观察。", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await work.locator(`[data-workbench-id="${first.id}"]`).waitFor();
  console.log("PASS 历史按分析合并追问；回看旧内容不改任务，继续读取最新版本");
  console.log("PASS 返回对话不取消任务；重启恢复当前分析；窄窗仍可输入；不同分析不串");
}

module.exports = { workbench };
