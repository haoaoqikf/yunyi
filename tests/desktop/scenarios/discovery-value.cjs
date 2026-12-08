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
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("我正在做 CSS 侧栏，怎么恢复任务？ https://private.test/fixture-private-phrase",
    "收到，先核对界面恢复。");
  assert.equal(await entry(baseline).count(), 0, "没有授权时不退回旧新闻推荐");
  assert.equal(count(), 0, "旧后台授权不能把摘要发给模型");
  await send("开启全局执行授权", "后台任务需要全局执行授权。请确认是否开启。");
  let grant = page.getByRole("region", { name: "授权云仪使用全部功能", exact: true }).last();
  await grant.getByText("后台把简短任务摘要和公开候选发送给当前配置的模型，用于筛选推荐。", { exact: true }).waitFor();
  await grant.getByRole("button", { name: "取消任务" }).click();
  await grant.getByText("已取消开启授权。", { exact: true }).waitFor();
  assert.equal(count(), 0, "取消不会授予后台模型用途");
  await send("开启全局执行授权", "后台任务需要全局执行授权。请确认是否开启。");
  grant = page.getByRole("region", { name: "授权云仪使用全部功能", exact: true }).last();
  await grant.getByRole("button", { name: "永久授权全部功能" }).click();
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
  console.log("PASS 目标驱动发现：授权范围自动生效、旧授权和取消不外发、切题、故障不推荐、忽略与重启");
}

module.exports = { discoveryValue };
