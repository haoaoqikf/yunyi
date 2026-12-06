const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

/** 用真实供应商确认两个普通编码问题的回复归属和可见等待。 */
async function parallelLive(page, timeout) {
  const editor = page.getByRole("textbox", { name: "消息" });
  const qs = [
    ["请解释为什么 Python 的可变默认参数容易出问题，给一段两行示例和一种修正。答复须包含“默认参数”，不要调用工具。", /默认参数/],
    ["请简要解释 SQLite 在事务失败时为何应回滚，给出一条 SQLite 的回滚命令。答复须包含 ROLLBACK，不要调用工具。", /ROLLBACK/i],
  ];
  async function send(prompt) {
    await editor.fill(prompt);
    await page.locator('button[aria-label="发送"]:enabled').waitFor({ timeout });
    const start = performance.now();
    await editor.press("Enter");
    const question = page.locator('article[data-author="user"]').filter({ hasText: prompt });
    await question.waitFor({ timeout });
    return { start, question };
  }
  const first = await send(qs[0][0]);
  const second = await send(qs[1][0]);
  await editor.fill("打开任务面板");
  await editor.press("Enter");
  const board = page.getByRole("region", { name: "任务", exact: true });
  await board.waitFor({ timeout });
  // Fast replies may have completed before the board mounts and need no task row.
  await Promise.all([first, second].map(({question}, index) => {
    const final = question.locator("xpath=following-sibling::article[1][@data-author='assistant' and starts-with(@id,'msg-')]");
    return Promise.any([
      board.getByText(qs[index][0], { exact: true }).waitFor({ timeout }),
      final.waitFor({ state: "attached", timeout }),
    ]);
  }));
  if (process.env.YUNYI_BUSINESS_EVIDENCE) {
    const path = require("node:path");
    await page.screenshot({ path: path.join(process.env.YUNYI_BUSINESS_EVIDENCE, "yunyi-live-task-board.png"), animations: "disabled", caret: "hide" });
  }
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  const times = await Promise.all([first, second].map(async ({start, question}, index) => {
    const questionId = (await question.getAttribute("id")).replace("msg-", "");
    const activity = page.locator(`#reply-in-progress-${questionId}`);
    const final = question.locator("xpath=following-sibling::article[1][@data-author='assistant' and starts-with(@id,'msg-')]");
    await Promise.race([activity.waitFor({ timeout }).catch(() => {}), final.waitFor({ timeout })]);
    const visibleMs = Math.round(performance.now() - start);
    const outcome = await Promise.race([
      final.waitFor({ timeout }).then(() => "complete"),
      question.getByRole("button", { name: "重试", exact: true }).waitFor({ timeout }).then(() => "failed"),
    ]);
    assert.equal(outcome, "complete", "真实模型请求失败，请查看状态码。");
    assert.match(await final.innerText(), qs[index][1]);
    return { visibleMs, completeMs: Math.round(performance.now() - start) };
  }));
  // 这里量到的是浏览器可见阶段，不将等待提示当作首 token。
  console.log("PASS OpenCode Go / deepseek-v4.1-flash: 两条独立问题", JSON.stringify(times));
}
module.exports = { parallelLive };
