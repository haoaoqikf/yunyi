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
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  sample("r1", "2026-12-04T05:05:00Z", "recovered", 77);
  await task.getByRole("button", { name: "立即运行" }).click();
  await page.getByText(/电脑物理内存观察.*已恢复/).waitFor();
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  await businessShot(page, "T04", "observation-controls");
  await task.getByRole("button", { name: "暂停", exact: true }).click();
  await task.getByText(/电脑物理内存观察 · 暂停/).waitFor();
  console.log("PASS 对话登记仓库外观察，告警仅投递一次、恢复只写对话，并可从任务卡暂停");
}
module.exports = { suggestions };
