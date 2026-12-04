const assert = require("node:assert/strict");

const fs = require("node:fs");
const path = require("node:path");

async function suggestions(page, { calls, data, events }) {
  const editor = page.getByRole("textbox", { name: "消息" });
  const starters = page.getByRole("group", { name: "可以试试" });
  const contextual = page.getByRole("group", { name: "建议的下一步" });
  const sent = () => calls.filter(({ method }) => method === "chat.send").map(({ params }) => params.text);
  const replied = (text) => page.getByText(text, { exact: true }).waitFor();

  await starters.waitFor();
  assert.equal(await starters.getByRole("button").count(), 3);
  await editor.fill("这段草稿不要覆盖");
  await starters.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "这段草稿不要覆盖");
  await editor.clear();
  const starter = starters.getByRole("button", { name: "查看电脑状态" });
  await starter.focus();
  await starter.press("Enter");
  assert.match(await editor.inputValue(), /查看这台电脑的状态/);
  assert.deepEqual(sent(), []);
  assert.equal(await editor.evaluate((node) => node === document.activeElement), true);
  await editor.fill("看看本机当前内存占用");
  await editor.press("Enter");
  await replied("本机物理内存占用 64%。");
  assert.deepEqual(sent(), ["看看本机当前内存占用"]);
  console.log("PASS 开场建议可用键盘选中，只填可编辑草稿，不自动发送");

  await contextual.getByRole("button", { name: "内存异常时提醒我" }).waitFor();
  await editor.fill("继续写自己的问题");
  await contextual.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "继续写自己的问题");
  await editor.clear();
  await contextual.getByRole("button", { name: "内存异常时提醒我" }).click();
  await contextual.waitFor({ state: "hidden" });
  const watchDraft = await editor.inputValue();
  assert.match(watchDraft, /连续 3 次超过 85%/);
  assert.equal(sent().length, 1);
  await editor.fill(watchDraft.replace("85%", "90%"));
  await editor.press("Enter");
  await replied("内存观察已登记。");
  assert.match(sent()[1], /连续 3 次超过 90%/);
  await page.getByText(/电脑物理内存观察 · 启用/).waitFor();
  console.log("PASS 查内存后建议观察，编辑阈值后才走正常聊天和真实登记");

  await editor.fill("再看一下本机当前内存使用率");
  await editor.press("Enter");
  await replied("本机物理内存占用 68%。");
  await contextual.getByRole("button", { name: "调整内存提醒阈值" }).waitFor();
  assert.equal(await contextual.getByRole("button", { name: "内存异常时提醒我" }).count(), 0);
  await contextual.getByRole("button", { name: "查看内存观察记录" }).click();
  assert.match(await editor.inputValue(), /电脑物理内存观察.*recent-memory/);
  assert.equal(sent().length, 3);
  await editor.fill("讲个笑话");
  await editor.press("Enter");
  await replied("这是一条与内存无关的回答。");
  await contextual.waitFor({ state: "hidden" });
  console.log("PASS 已有观察时切到管理建议，无关回答不推荐");

  const task = page.locator(".feedback").filter({ hasText: "电脑物理内存观察" });
  const input = path.join(data, "tasks", "recent-memory", "sample.json");
  function sample(id, time, type, usage) {
    fs.writeFileSync(input, JSON.stringify({
      kind: "event", version: 1, id, source: "local-device", subject: "memory",
      type, time, facts: { usage_percent: usage, threshold_percent: 90 },
    }));
  }
  sample("a1", "2026-12-04T05:00:00Z", "alert", 93);
  await task.getByRole("button", { name: "立即运行" }).click();
  await page.getByText(/电脑物理内存观察.*检测到异常/).waitFor();
  await contextual.getByRole("button", { name: "暂停这项观察" }).click();
  assert.match(await editor.inputValue(), /暂停.*电脑物理内存观察.*recent-memory/);
  assert.equal(sent().length, 4);
  await editor.clear();
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  sample("r1", "2026-12-04T05:05:00Z", "recovered", 77);
  await task.getByRole("button", { name: "立即运行" }).click();
  await page.getByText(/电脑物理内存观察.*已恢复/).waitFor();
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  await task.getByRole("button", { name: "暂停", exact: true }).click();
  await task.getByText(/电脑物理内存观察 · 暂停/).waitFor();
  await contextual.getByRole("button", { name: "暂停这项观察" }).waitFor({ state: "hidden" });
  console.log("PASS 仓库外脚本的告警和恢复通过真实核心，告警提供建议，暂停后不再建议暂停");
}
module.exports = { suggestions };
