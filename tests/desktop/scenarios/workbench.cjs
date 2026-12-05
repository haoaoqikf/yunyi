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
  await page.getByRole("complementary", { name: "分析控制台" }).waitFor();
  assert(await controls.getByRole("checkbox", { name: "日本" }).isChecked());
  assert.equal(await layout.getAttribute("data-workbench-rail"), "true");
  await wait(() => ["CHN", "JPN", "KOR"].every(c => fs.existsSync(marker(gdp, c, "requested"))));
  await work.getByText("已收到 0 / 3 个国家的数据", { exact: true }).waitFor();
  release(gdp, "CHN");
  await work.getByRole("group", { name: "人均国内生产总值趋势" }).waitFor();
  await work.getByText("已收到 1 / 3 个国家的数据", { exact: true }).waitFor();
  await controls.getByRole("spinbutton", { name: "起始年份" }).fill("2010");
  await controls.getByRole("spinbutton", { name: "结束年份" }).fill("2022");
  await controls.getByRole("button", { name: "应用年份" }).click();
  await work.getByText("2010–2022 · 2015 年不变美元", { exact: true }).waitFor();
  const first = await snapshot();
  assert.equal(first.start, 2010);
  assert.equal(first.end, 2022);
  await send("换成人均国民收入，把日本去掉");
  await work.getByRole("heading", { name: "人均国民总收入" }).waitFor();
  const changed = await snapshot();
  assert.equal(changed.id, first.id);
  assert(changed.version > first.version);
  assert.equal(changed.start, first.start);
  assert.equal(changed.end, first.end);
  assert.deepEqual(changed.countries, ["CHN", "KOR"]);
  assert.equal(await controls.getByRole("checkbox", { name: "日本" }).isChecked(), false);
  await wait(() => fs.existsSync(marker(gni, "CHN", "requested")));
  release(gdp, "JPN"); release(gdp, "KOR"); release(gni, "CHN");
  await work.getByRole("group", { name: "人均国民总收入趋势" }).waitFor();
  assert.equal(await work.getByRole("term").getByText("日本", { exact: true }).count(), 0);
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
  await work.getByText("数据已更新", { exact: true }).waitFor();
  await page.setViewportSize({ width: 700, height: 780 });
  await layout.evaluate(node => node.getAttribute("data-preview-layout"));
  await work.getByRole("region", { name: "数据筛选" }).waitFor();
  assert.equal(await layout.getAttribute("data-preview-layout"), "focus");
  await close.focus();
  await page.keyboard.press("Escape");
  await work.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "打开数据工作台");
  await restart();
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal(await work.count(), 0);
  await card.click();
  await work.getByText("2010–2022 · 2015 年不变美元", { exact: true }).waitFor();
  assert.equal((await snapshot()).id, first.id);
  console.log("PASS 自动工作台及宽窄布局、并行取数与部分可用、控件/对话共享状态、拒绝旧结果、关闭和恢复");
}

module.exports = { workbench };
