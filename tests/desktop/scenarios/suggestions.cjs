const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function suggestions(page, { calls, data, events }) {
  const editor = page.getByRole("textbox", { name: "消息" });
  const sent = () => calls.filter(({ method }) => method === "chat.send").map(({ params }) => params.text);
  const send = async (prompt, reply) => {
    await editor.fill(prompt);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await editor.press("Enter");
    await page.getByText(reply, { exact: true }).waitFor();
  };

  await send("看看本机当前内存占用", "本机物理内存占用 64%。");
  await send("本机内存连续 3 次超过 90% 时提醒我，恢复到 80% 后留下记录。", "内存观察已登记。");
  assert.match(sent()[1], /连续 3 次超过 90%/);
  const task = page.locator(".feedback").filter({ hasText: "电脑物理内存观察" });
  await task.getByText(/电脑物理内存观察 · 启用/).waitFor();

  const tasks = path.join(data, "tasks");
  const entries = fs.readdirSync(tasks).filter(name => /^task-\d+$/.test(name));
  assert.equal(entries.length, 1, "一次请求只创建一份脚本目录");
  assert.equal(events.filter(({ name }) => name === "reminder").length, 0, "自定义脚本不自动试跑");
  const input = path.join(tasks, entries[0], "sample.json");
  function sample(id, time, type, usage) {
    fs.writeFileSync(input, JSON.stringify({
      kind: "event", version: 1, id, source: "local-device", subject: "memory",
      type, time, facts: { usage_percent: usage, threshold_percent: 90 },
    }));
  }
  sample("a1", "2026-12-04T05:00:00Z", "alert", 93);
  await task.getByRole("button", { name: "立即运行" }).click();
  await page.getByText("「电脑物理内存观察」检测到异常。当前使用率：93%；阈值：90%", {exact:true}).waitFor({timeout:6000});
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  sample("r1", "2026-12-04T05:05:00Z", "recovered", 77);
  await task.getByRole("button", { name: "立即运行" }).click();
  await page.getByText("「电脑物理内存观察」已恢复。当前使用率：77%；阈值：90%", {exact:true}).waitFor();
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  const originalFacts = await page.evaluate(async () => {
    const reply = await window.__TAURI_INTERNALS__.invoke("core_request", {
      request: {version: 1, kind: "request", id: crypto.randomUUID(), method: "timeline", params: {}},
    });
    if (reply.error) throw new Error(reply.error);
    return reply.result.messages.flatMap(message => {
      const observation = message.detail?.observation;
      return observation?.subject === "memory" ? [observation.facts] : [];
    });
  });
  assert.deepEqual(originalFacts, [
    {usage_percent:93, threshold_percent:90},
    {usage_percent:77, threshold_percent:90}
  ], "可读文字不应改写原始观察字段或数值");
  await businessShot(page, "T04", "observation-controls");
  await task.getByRole("button", { name: "暂停", exact: true }).click();
  await task.getByText(/电脑物理内存观察 · 暂停/).waitFor();
  console.log("PASS 对话登记仓库外观察，告警仅投递一次、恢复只写对话，并可从任务卡暂停");

  await send("做一个内存监控，使用率超80%告诉我。", "已登记内存阈值监控，每分钟检查一次。");
  const pressure = page.locator(".feedback").filter({ hasText: "物理内存 80% 监控" });
  await pressure.getByText(/物理内存 80% 监控 · 启用/).waitFor();
  await pressure.getByRole("status").getByText("首次采样成功", {exact:true}).waitFor();
  const monitors = fs.readdirSync(tasks).filter(name => /^task-\d+$/.test(name) && name !== entries[0]);
  assert.equal(monitors.length, 1, "无效计划不保存目录，纠正后只登记一个任务");
  const registered = await page.evaluate(async () => {
    const reply = await window.__TAURI_INTERNALS__.invoke("core_request", {
      request: {version: 1, kind: "request", id: crypto.randomUUID(), method: "background.get", params: {}},
    });
    if (reply.error) throw new Error(reply.error);
    return reply.result;
  });
  assert.deepEqual(registered.items.find(item => item.id === monitors[0])?.schedule,
    {kind: "interval", seconds: 60}, "内存监控使用由核心保存的一分钟默认频率");
  await businessShot(page, "T04", "memory-default");
  console.log("PASS 默认每分钟检查，错误计划由模型重试，任务启用与首采成功分开显示");
}
module.exports = { suggestions };
