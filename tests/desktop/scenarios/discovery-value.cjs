const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function discoveryValue(page, { data, events, request, restart }) {
  const panel = page.getByRole("complementary", { name: "发现", exact: true });
  const box = page.getByRole("textbox", { name: "消息" });
  const baseline = "Chromium CSS compatibility release";
  const explored = "Keeping state after the inspector closes";
  const entry = title => panel.getByRole("button", { name: `填入问题：${title}`, exact: true });
  async function send(text, reply) {
    await box.fill(text);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await box.press("Enter");
    await page.getByText(reply, { exact: true }).last().waitFor();
  }
  async function marker(label) {
    for (let i = 0; i < 180; i++) {
      if (fs.existsSync(path.join(data, `discovery-ranked-${label}`))) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw Error(`缺少真实 HTTP 判断请求：${label}`);
  }
  const count = () => fs.readdirSync(data).filter(s => s.startsWith("discovery-ranked-")).length;
  const read = () => request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
  const mode = process.env.YUNYI_DISCOVERY_FIXTURE || "authorized";
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  if (mode !== "authorized") {
    const heading = "CSS scrolling fix lands";
    const later = "CSS focus restoration update";
    await send("查看当前授权", "当前执行授权");
    const trust = page.getByRole("region", { name: "当前执行授权", exact: true }).last();
    await trust.getByText(mode === "fresh" ? "未授权" : "已全局授权", { exact: true }).waitFor();
    assert.equal(await trust.getByText("发现推荐", { exact: true }).count(), 0);
    assert.equal(await panel.count(), 0);
    const context = "我正在用 CSS 和 WebView 修复侧栏滚动。";
    await send(context, "已收到，继续处理。");
    await entry(heading).waitFor();
    assert.equal(await entry("CSS compatibility release").count(), 0, "一个技术词不应出推荐");
    assert.equal(await entry("A supermarket opening report").count(), 0);
    await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    await restart();
    await page.getByText("本地核心已连接", { exact: true }).waitFor();
    assert.deepEqual((await read()).result.discovery.items.filter(x => x.kind === "change"), []);
    fs.writeFileSync(path.join(data, "new-public-candidate"), "");
    await restart();
    await entry(later).waitFor();
    assert.equal(await entry(heading).count(), 0, "忽略不因重启复现");
    await send("换个话题，我正在研究海水淡化的维护成本。", "已收到，继续处理。");
    await panel.waitFor({ state: "detached" });
    assert.equal(await entry(later).count(), 0, "新任务没有匹配项就不展示");
    assert.equal(fs.existsSync(path.join(data, "unexpected-discovery-model-call")), false);
    assert.ok(!events.some(e => e.name === "reminder"), "发现不主动发通知");
    console.log("PASS 发现自动运行，无独立授权、静默、去噪、忽略持久化、新材料可补充及换任务：" + mode);
    return;
  }
  await send("查看当前授权", "当前执行授权");
  const trust = page.getByRole("region", { name: "当前执行授权", exact: true }).last();
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  assert.equal(await trust.getByText("发现推荐", { exact: true }).count(), 0);
  await send("我正在做 CSS 侧栏，怎么恢复任务？ https://private.test/fixture-private-phrase",
    "收到，先核对界面恢复。");
  await marker("first");
  await entry(explored).waitFor();
  assert.equal(await entry(baseline).count(), 0, "只有关键词重合的发布不应抢占位置");
  assert.match(await panel.innerText(), /用复盘里的回归用例核对侧栏关闭后任务状态/);
  await entry(explored).click();
  assert.match(await box.inputValue(), /^请核实.*https:\/\/(?:example|other)\.test\/state$/);
  await box.clear();
  await page.reload();
  await entry(explored).waitFor();
  await send("清除发现目标", "已清除发现目标。");
  await entry(explored).waitFor(); // 无目标文本变化，复用同一判断。
  await read();
  assert.equal(count(), 1);
  await send("设定发现任务：CSS 复核旧任务", "已设定发现任务：CSS 复核旧任务。");
  await marker("late");
  await send("设定发现任务：CSS 新话题任务", "已设定发现任务：CSS 新话题任务。");
  assert.equal(await entry(explored).count(), 0, "任务切换后不得继续显示旧结果");
  fs.writeFileSync(path.join(data, "discovery-release"), "");
  await marker("new");
  await page.waitForTimeout(400);
  assert.equal(await entry(explored).count(), 0, "晚到结果不得越过版本，空判断不走规则");
  assert.equal(await entry(baseline).count(), 0);
  await send("设定发现任务：CSS 核对故障边界", "已设定发现任务：CSS 核对故障边界。");
  await marker("fallback");
  await page.waitForTimeout(500);
  assert.equal(await entry(baseline).count(), 0, "无效证据不能显示，也不回退旧新闻");
  assert.equal(await entry(explored).count(), 0);
  await send("设定发现任务：CSS 模型服务不可用", "已设定发现任务：CSS 模型服务不可用。");
  await marker("offline");
  await page.waitForTimeout(500);
  assert.equal(await entry(baseline).count(), 0, "供应商失败也不回退旧新闻");
  assert.equal(await entry(explored).count(), 0);
  await send("早上好", "闲聊仍可正常回复。");
  assert.equal(count(), 5, "闲聊和刷新不应重发判断");
  await send("设定发现任务：CSS 恢复任务", "已设定发现任务：CSS 恢复任务。");
  await marker("returned");
  await entry(explored).waitFor();
  await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
  await panel.waitFor({ state: "detached" });
  await restart();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal((await read()).result.discovery.items.length, 0, "忽略与候补同样跨重启生效");
  assert.ok(!events.some(e => e.name === "reminder"), "没有主动系统通知");
  console.log("PASS 目标驱动发现：仅复用已明确授权的摘要用途、切题、故障不推荐、忽略与重启");
}

module.exports = { discoveryValue };
