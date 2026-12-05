const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

async function discovery(page, { calls, request, restart, events }) {
  page.setDefaultTimeout(15000);
  const toggle = page.getByRole("button", { name: "值得看看", exact: true });
  const box = page.getByRole("textbox", { name: "消息" });
  const panel = page.getByRole("region", { name: "值得看看" });
  const open = async () => {
    if (!await panel.isVisible()) await toggle.click();
    await panel.waitFor();
  };
  const close = async () => {
    if (await panel.isVisible()) await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
  };
  const send = async (question, answer) => {
    if (question !== null) await box.fill(question);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await box.press("Enter");
    await page.getByText(answer, { exact: true }).waitFor();
  };
  const timeline = async () => {
    const r = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(r.error, undefined);
    return r.result;
  };
  const wait = async (test) => {
    for (let i = 0; i < 100; i++) {
      const value = await test();
      if (value) return value;
      await new Promise(r => setTimeout(r, 120));
    }
    throw Error("等候发现记录超时");
  };
  const items = async () => (await timeline()).discovery.items;
  const writes = () => calls.filter(x => x.method === "chat.send").length;
  const headline = "CSS compatibility improves in Chromium";
  await open();
  assert.equal(await panel.getByText("项目关注", { exact: true }).count(), 0);
  assert.equal(await panel.getByText("添加关注", { exact: true }).count(), 0);
  assert.equal(await panel.getByText("设个定时任务", { exact: true }).count(), 0);
  await close();

  await send("帮我分析浏览器 CSS 兼容性，我在做一个交互网页。", "可以从 CSS 属性、浏览器版本和回退样式三方面检查。");
  const change = await wait(async () => (await items()).find(item => item.kind === "change" && item.title === headline));
  assert.match(change.source.url, /^https:\/\/(?:example|other)\.test\/css-compat$/);
  assert.ok(change.source.time);
  assert.equal((await items()).filter(item => item.kind === "change").length, 1, "合并两处报道，滤掉无关新闻");
  assert.equal((await timeline()).background?.length ?? 0, 0, "推断兴趣不登记长期任务");
  assert.equal(events.filter(x => x.name === "reminder").length, 0);

  const before = writes();
  await box.fill("正在编辑的内容");
  await open();
  const row = panel.getByRole("button", { name: headline, exact: true });
  await row.waitFor();
  assert.equal(await row.isDisabled(), true);
  await close();
  assert.equal(await box.inputValue(), "正在编辑的内容");
  assert.equal(writes(), before);
  await box.clear();
  await open();
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, "discovery-desktop.png") });
  }
  await page.setViewportSize({ width: 420, height: 760 });
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 420 && bounds.y >= 0);
  if (evidence) await page.screenshot({ path: path.join(evidence, "discovery-narrow.png") });
  await row.focus();
  await row.press("Enter");
  assert.ok((await box.inputValue()).includes(change.source.url));
  assert.equal(writes(), before, "选中只写草稿");
  await send(null, "我已收到你选择核查的发布。");
  await open();
  const skipped = panel.getByRole("button", { name: `略过：${headline}` });
  await skipped.click();
  await wait(async () => !(await items()).some(item => item.id === change.id));
  await close();

  await send("我正在设计一个网页的交互流程，先给我一些建议", "先明确网页的用途与可操作范围。");
  const capability = await wait(async () => (await items()).find(item => item.kind === "capability"
    && /网页/.test(item.title)));
  await open();
  await panel.getByRole("heading", { name: "可以试试", exact: true }).waitFor();
  await panel.getByRole("button", { name: capability.title, exact: true }).click();
  assert.ok((await box.inputValue()).length > 0);
  assert.equal(writes(), before + 2);
  assert.ok((await items()).some(item => item.id === capability.id), "点击本身不算用过");
  await send("试着生成这个网页，看看能不能保存。", "第一次没有保存网页。");
  assert.ok((await items()).some(item => item.id === capability.id), "生成失败不能记录为用过");
  await send("直接帮我生成一个网页，里面有一个操作按钮。", "本轮网页已经生成。");
  await wait(async () => !(await items()).some(item => item.id === capability.id));

  await restart();
  await send("接着讨论可操作的网页交互，但先不用做文件。", "可以继续完善网页交互。");
  assert.ok(!(await items()).some(item => item.kind === "capability" && /网页/.test(item.title)),
    "真实核心重启后已使用能力仍不做入门推荐");
  // 缓存已有真实 RSS 解析的条目；单词误配不能靠“不采集”碰巧通过。
  await send("换个话题：first、plan", "这些单词没有说明具体关注对象。");
  assert.equal((await items()).filter(item => item.kind === "change").length, 0,
    "first、非停词 plan 及旧 CSS 话题均不能生成无关新闻");
  await send("换个话题，我想研究 incremental bundling 在构建链里怎么用。", "增量打包的关键是识别受影响模块。");
  const novel = await wait(async () => (await items()).find(item => item.kind === "change"));
  assert.equal(novel.title, "Incremental bundling lands in Rivet");
  assert.match(novel.reason, /incremental bundling/);
  assert.match(novel.draft, /核实.*incremental bundling.*实际影响/);
  assert.match(novel.source.url, /^https:\/\/(?:example|other)\.test\/incremental$/);
  const writesBeforeNovelClick = writes();
  await open();
  await panel.getByRole("button", { name: novel.title, exact: true }).click();
  assert.equal(await box.inputValue(), novel.draft, "草稿忠实保留主题和可信来源，保持可编辑");
  assert.equal(writes(), writesBeforeNovelClick);
  assert.equal(events.filter(x => x.name === "reminder").length, 0);
  console.log("PASS 非 GitHub 新闻、相关性、合并去重、无长期任务、窄窗、草稿保护、真实能力使用记录、核心重启、通用单词误判和新技术短语");
}
module.exports = { discovery };
