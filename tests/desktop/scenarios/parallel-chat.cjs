const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function parallelChat(page, { calls, data, request, disconnect, reconnect }) {
  page.setDefaultTimeout(16000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const sendButton = page.getByRole("button", { name: "发送", exact: true });
  const firstQuestion = "任务甲：给一段独立回答";
  const secondQuestion = "任务乙：给另一段独立回答";
  const firstText = "甲的第一段已经收到。";
  const secondText = "乙的独立回答已经收到。";
  const draft = "两个任务都在运行时写的草稿";
  const inbox = page.locator("article[data-author='assistant']");
  const pending = id => page.locator(`#reply-in-progress-${id}[data-status='生成中']`);
  const timeline = async () => {
    const result = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(result.error, undefined);
    return result.result;
  };
  const send = async value => {
    await editor.fill(value);
    assert.equal(await sendButton.isEnabled(), true);
    await editor.press("Enter");
  };

  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send(firstQuestion);
  await inbox.getByText(firstText, { exact: true }).waitFor();
  await send(secondQuestion);
  await inbox.getByText(secondText, { exact: true }).waitFor();
  const active = await timeline();
  const first = active.messages.find(message => message.body === firstQuestion);
  const second = active.messages.find(message => message.body === secondQuestion);
  assert(first?.id && second?.id && first.id < second.id);
  assert.deepEqual(active.streams.map(frame => frame.question).sort((a,b) => a-b), [first.id, second.id]);
  assert.equal(active.streams.find(frame => frame.question === first.id).body, firstText);
  assert.equal(active.streams.find(frame => frame.question === second.id).body, secondText);
  assert(fs.existsSync(path.join(data, "parallel-a")) && fs.existsSync(path.join(data, "parallel-b")));
  await pending(first.id).getByText(firstText, { exact: true }).waitFor();
  await pending(second.id).getByText(secondText, { exact: true }).waitFor();

  await editor.fill(draft);
  await disconnect();
  await page.getByText("本地核心已断开。", { exact: true }).waitFor();
  reconnect();
  await page.getByRole("button", { name: "重新连接", exact: true }).click();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pending(first.id).getByText(firstText, { exact: true }).waitFor();
  await pending(second.id).getByText(secondText, { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);

  await pending(first.id).getByRole("button", { name: "停止回答", exact: true }).click();
  await pending(first.id).waitFor({ state: "detached" });
  const stopped = page.locator(`#reply-in-progress-${first.id}[data-status='回答中断']`);
  await stopped.getByText(firstText, { exact: true }).waitFor();
  assert.equal(await stopped.getByRole("button", { name: "停止回答", exact: true }).count(), 0);
  const finished = page.locator("article[data-author='assistant'][data-status='完成']").filter({ has: page.getByText(secondText, { exact: true }) });
  await finished.waitFor();
  assert.equal(await finished.evaluate(node => node.previousElementSibling?.id), "msg-" + second.id);
  assert.equal(await stopped.evaluate(node => node.previousElementSibling?.id), "msg-" + first.id);
  assert.equal(await editor.inputValue(), draft);
  assert.equal((await timeline()).streams.length, 0);
  assert.deepEqual(calls.filter(call => call.method === "chat.stop").map(call => call.params.question), [first.id]);
  assert.equal(calls.filter(call => call.method === "chat.send").length, 2);
  console.log("PASS 两条独立任务真实并发，断线恢复各自快照，只停止甲、乙完成并回到各自原问题");
}

module.exports = { parallelChat };
