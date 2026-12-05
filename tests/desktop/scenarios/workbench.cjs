const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function workbench(page, { data, request, restart }) {
  page.setDefaultTimeout(12000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const layout = page.locator(".layout");
  const work = page.getByRole("complementary", { name: "数据分析工作台" });
  const controls = page.getByRole("region", { name: "数据筛选" });
  const close = work.getByRole("button", { name: "关闭", exact: true });
  const snapshot = async () => {
    const { error, result } = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(error, undefined);
    return result.workbenches[0];
  };
  const wait = async (fn) => {
    const until = Date.now() + 8000;
    while (Date.now() < until) {
      const result = await fn();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error("等待验收状态超时");
  };
  const gdp = "NY.GDP.PCAP.KD", gni = "NY.GNP.PCAP.KD";
  const marker = (m, c, t) => path.join(data, `${m}-${c}.${t}`);
  const release = (m, c) => fs.writeFileSync(marker(m, c, "release"), "");
  const send = async (text) => {
    await editor.fill(text);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await editor.press("Enter");
  };

  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("一句话说明你是谁");
  await page.getByText("普通问题留在对话里。", { exact: true }).waitFor();
  assert.equal(await work.count(), 0);
  await send("比较过去40年中国、日本、韩国的人均 GDP");
  await work.waitFor();
  assert.equal(await controls.isVisible(), false);
  const filter = work.getByRole("button", { name: "筛选", exact: true });
  await filter.click();
  assert(await controls.getByRole("checkbox", { name: "日本" }).isChecked());
  await wait(() => ["CHN", "JPN", "KOR"].every(c => fs.existsSync(marker(gdp, c, "requested"))));
  await work.getByText("已收到 0 / 3 个国家的数据", { exact: true }).waitFor();
  release(gdp, "CHN");
  const trend = work.getByRole("group", { name: "人均国内生产总值趋势" });
  await trend.waitFor();
  async function yearsFit(graph, years) {
    await graph.locator("canvas").waitFor();
    const labels = graph.locator(".annual-chart-ticks [data-year]");
    assert.equal(await labels.first().textContent(), String(years[0]));
    assert.equal(await labels.last().textContent(), String(years[1]));
    assert(await labels.evaluateAll(nodes => {
      const outer = nodes[0].closest(".annual-chart").getBoundingClientRect();
      const boxes = nodes.map(node => node.getBoundingClientRect());
      return boxes.every((box,i) => box.left >= outer.left && box.right <= outer.right
        && (!i || boxes[i-1].right < box.left));
    }), "年份应完整显示且不得相互覆盖。");
  }
  await yearsFit(trend, [(await snapshot()).start, (await snapshot()).end]);
  await work.getByText("已收到 1 / 3 个国家的数据", { exact: true }).waitFor();
  await businessShot(page, "W04", "wide-partial");
  const progress = page.getByRole("complementary", { name: "任务进度", exact: true });
  await page.setViewportSize({ width: 1440, height: 940 });
  await progress.getByText("已取回 1 / 3 个序列", { exact: true }).waitFor();
  await controls.getByRole("checkbox", { name: "日本" }).press("Escape");
  await work.getByRole("button", { name: "查看原始数据", exact: true }).click();
  const table = work.getByRole("table", { name: "原始数据", exact: true });
  const central = page.getByRole("region", { name: "当前分析趋势", exact: true });
  await table.waitFor();
  await central.getByRole("group", { name: "人均国内生产总值趋势" }).waitFor();
  assert.equal(await central.getAttribute("data-task-version"), String((await snapshot()).version));
  assert.equal(await progress.getByText("已取回 1 / 3 个序列", { exact: true }).isVisible(), true);
  assert.equal(await table.getByRole("columnheader", { name: "日本" }).count(), 1);
  const divider = page.getByRole("separator", { name: "调整对话与预览宽度" });
  const before = await divider.boundingBox();
  assert(before);
  await page.mouse.move(before.x + before.width / 2, before.y + 30);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 40, before.y + 30);
  await page.mouse.up();
  const after = await divider.boundingBox();
  assert(after && Math.abs(after.x - before.x - 40) < 3, "三区布局拖动以中央和右栏的共同宽度计算");
  await businessShot(page, "W04", "three-regions");
  await work.getByRole("button", { name: "返回趋势", exact: true }).click();
  await table.waitFor({ state: "detached" });
  await filter.click();

  const range20 = work.getByRole("button", { name: "20 年", exact: true });
  await range20.click();
  const twenty = await wait(async () => {
    const current = await snapshot();
    return current.end - current.start === 19 && current;
  });
  await work.getByRole("button", { name: "20 年", exact: true, pressed: true }).waitFor();
  await yearsFit(trend, [twenty.start, twenty.end]);
  assert.equal(await controls.isVisible(), false);
  await filter.click();

  await controls.getByRole("spinbutton", { name: "起始年份" }).fill("2010");
  await controls.getByRole("spinbutton", { name: "结束年份" }).fill("2022");
  await controls.getByRole("button", { name: "应用年份" }).click();
  await work.getByText("2010–2022 · 2015 年不变美元", { exact: true }).waitFor();
  const first = await snapshot();
  assert.equal(first.start, 2010);
  assert.equal(first.end, 2022);
  await controls.getByRole("spinbutton", { name: "起始年份" }).press("Escape");
  assert.equal(await work.isVisible(), true);
  assert.equal(await controls.isVisible(), false);
  await send("换成人均国民收入，把日本去掉");
  await work.getByRole("heading", { name: "人均国民总收入" }).waitFor();
  const changed = await snapshot();
  assert.equal(changed.id, first.id);
  assert(changed.version > first.version);
  assert.equal(changed.start, first.start);
  assert.equal(changed.end, first.end);
  assert.deepEqual(changed.countries, ["CHN", "KOR"]);
  await filter.click();
  assert.equal(await controls.getByRole("checkbox", { name: "日本" }).isChecked(), false);
  await filter.click();
  await wait(() => fs.existsSync(marker(gni, "CHN", "requested")));
  release(gdp, "JPN"); release(gdp, "KOR"); release(gni, "CHN");
  await work.getByRole("group", { name: "人均国民总收入趋势" }).waitFor();
  assert.equal(await work.getByRole("term").getByText("日本", { exact: true }).count(), 0);
  await businessShot(page, "W06", "followup-no-stale-japan");
  await close.click();
  await work.waitFor({ state: "detached" });
  release(gni, "KOR");
  const completed = await wait(async () => {
    const obj = await snapshot();
    return obj.phase === "complete" && obj;
  });
  assert.deepEqual(Object.keys(completed.series).sort(), ["CHN", "KOR"]);
  assert(!fs.existsSync(marker(gni, "JPN", "requested")));
  assert.equal(await work.count(), 0);
  const card = page.getByRole("button", { name: "打开数据工作台", exact: true }).last();
  await card.click();
  await work.getByText("数据已更新", { exact: true }).waitFor({ state: "attached" });
  await businessShot(page, "W06", "reopened-wide");
  const versionBeforeClose = (await snapshot()).version;
  await close.click();
  await work.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "退出当前分析" }).waitFor();
  await send("把韩国去掉");
  const afterClosedEdit = await wait(async () => {
    const current = await snapshot();
    return current.version > versionBeforeClose && current;
  });
  assert.equal(afterClosedEdit.id, first.id);
  assert.deepEqual(afterClosedEdit.countries, ["CHN"]);
  assert.equal(await work.count(), 0, "追问继续旧任务，但不抢开用户关闭的侧栏");
  await card.click();
  await work.getByText("数据已更新", { exact: true }).waitFor({ state: "attached" });
  await progress.waitFor({ state: "detached" });
  console.log("PASS 同一数据版本供左侧进度、对话趋势及右侧原始表；图闭合后追问不丢失分析上下文");

  await page.setViewportSize({ width: 700, height: 780 });
  await layout.evaluate(node => node.getAttribute("data-preview-layout"));
  await filter.waitFor();
  assert.equal(await work.getByRole("region", { name: "数据筛选" }).isVisible(), false);
  await yearsFit(work.getByRole("group", { name: "人均国民总收入趋势" }), [2010, 2022]);
  await filter.focus();
  await page.keyboard.press("Enter");
  await work.getByRole("region", { name: "数据筛选" }).waitFor();
  assert.equal(await layout.getAttribute("data-preview-layout"), "focus");
  await businessShot(page, "W05", "narrow-filters");
  await controls.getByRole("spinbutton", { name: "起始年份" }).press("Escape");
  assert.equal(await controls.isVisible(), false);
  await close.focus();
  await page.keyboard.press("Escape");
  await work.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "打开数据工作台");
  await restart();
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal(await work.count(), 0);
  await page.getByRole("button", { name: "退出当前分析" }).waitFor();
  await card.click();
  await work.getByText("2010–2022 · 2015 年不变美元", { exact: true }).waitFor();
  assert.equal((await snapshot()).id, first.id);
  await page.setViewportSize({ width: 1440, height: 940 });
  await send("比较 2020 到 2023 年中国和韩国的人均 GDP");
  const second = await wait(async () => {
    const current = await snapshot();
    return current.id !== first.id && current;
  });
  const currentView = work.locator(`[data-workbench-id="${second.id}"]`);
  await currentView.waitFor();
  await currentView.getByRole("button", { name: "查看原始数据" }).click();
  await table.getByRole("columnheader", { name: "韩国" }).waitFor();
  await send("把韩国去掉");
  const updatedSecond = await wait(async () => {
    const current = await snapshot();
    return current.id === second.id && current.countries.length === 1 && current;
  });
  await table.getByRole("columnheader", { name: "韩国" }).waitFor({ state: "detached" });
  await central.locator("ul").getByText("韩国", { exact: false }).waitFor({ state: "detached" });
  assert.equal(await central.getAttribute("data-task-version"), String(updatedSecond.version));
  assert.equal(await currentView.getAttribute("data-workbench-version"), String(updatedSecond.version));
  await page.locator(`button[data-preview-trigger="workbench-${first.id}"]`).first().click();
  const previous = work.locator(`[data-workbench-id="${first.id}"]`);
  await previous.waitFor();
  await previous.getByRole("button", { name: "查看原始数据" }).click();
  await table.getByRole("columnheader", { name: "中国" }).waitFor();
  assert.equal(await table.getByRole("columnheader", { name: "韩国" }).count(), 0);
  assert.equal(await previous.getAttribute("data-workbench-version"), String(afterClosedEdit.version));
  console.log("PASS 切换第二个分析后只更新第二份，第一份可从原消息恢复");
  console.log("PASS 自动工作台及宽窄布局、并行取数与部分可用、控件/对话共享状态、拒绝旧结果、关闭和恢复");
}

module.exports = { workbench };
