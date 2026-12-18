const assert = require("node:assert/strict");
const { businessShot } = require("../support/business-evidence.cjs");

async function startupScene(page, { calls }) {
  const editor = page.getByRole("textbox", {name:"消息",exact:true});
  const conversation = page.getByRole("region", {name:"当前回答",exact:true});
  const standby = page.getByRole("heading", {name:"今天想做什么？",exact:true});
  async function send(text) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await standby.waitFor();
  assert(!(await conversation.isVisible()), "一周前的历史不应占据启动首屏");
  assert(await editor.isVisible());
  await page.evaluate(() => {
    localStorage.setItem("yunyi.primary-document", JSON.stringify({
      id:"00000000-0000-0000-0000-000000000000",version:1,
    }));
    localStorage.setItem("yunyi.workspace-task", JSON.stringify({kind:"analysis",id:9999}));
    localStorage.setItem("yunyi.analysis-root-visible","true");
  });
  await page.reload();
  await standby.waitFor();
  assert(calls.some(request => request.method === "workbench.get" && request.params.id === 9999));
  assert(!calls.some(request => request.method === "resource.get"), "无有效引用的上次文档不读取、不自动打开");
  assert(!calls.some(request => request.method === "chat.send"));
  await businessShot(page,"A01","startup-standby-with-old-history");
  await send("打开历史");
  const history = page.getByRole("region", {name:"历史记录"});
  await history.getByRole("button", {name:/一周前的历史/}).waitFor();
  await page.getByRole("button", {name:"返回对话",exact:true}).click();
  await standby.waitFor();
  await send("打开历史");
  await history.getByRole("button",{name:"查看连续对话",exact:true}).click();
  await page.getByRole("region", {name:"连续对话",exact:true}).getByText("旧对话的答复。", {exact:true}).waitFor();
  await send("简单打个招呼");
  await conversation.getByText("新的对话仍会保留。", {exact:true}).waitFor();
  await editor.fill("还没发出的内容");
  await page.reload();
  await conversation.getByText("新的对话仍会保留。", {exact:true}).waitFor();
  assert.equal(await editor.inputValue(), "还没发出的内容");
  assert.equal(calls.filter(request => request.method === "chat.send").length,1,"历史与启动都不调用模型");
  console.log("PASS 智能启动：旧历史不铺首屏，刚刚的对话和草稿重载可恢复");
  // Use the real input event (not assigning a DOM value) to catch native maxlength clipping.
  const longDraft = "甲".repeat(12_000) + "请保留结尾";
  await editor.fill("");
  await editor.focus();
  await page.keyboard.insertText(longDraft);
  assert.equal(await editor.inputValue(), longDraft);
  await page.reload();
  await editor.waitFor();
  assert.equal(await editor.inputValue(), longDraft);
  await editor.press("Enter");
  const sent = calls.filter(request => request.method === "chat.send").at(-1);
  assert.equal(sent.params.text, longDraft, "整条指令（含唯一结尾）才可送到真实核心");
  console.log("PASS 长输入粘贴、草稿重载和协议写入不截断");

  const tooLarge = "甲".repeat(Math.ceil(4 * 1024 * 1024 / 3)) + "仍保留";
  await editor.fill(tooLarge);
  await page.getByText(/原文未截断、未发送/).waitFor();
  assert.equal(await page.getByRole("button", {name:"发送",exact:true}).isDisabled(), true);
  await editor.press("Enter");
  assert.equal(calls.filter(request => request.method === "chat.send").length, 2);
  assert(await editor.evaluate(node => node.value.endsWith("仍保留")));
  console.log("PASS 超过传输限制保留原文，回车也不会误发");
  assert(calls.filter(request => request.method === "timeline").every(request => request.params.compact === true));
  await send("新的短问题");
  await conversation.locator("article[data-author=assistant]").getByText("完成", {exact:true}).waitFor();
  await send("打开历史");
  await history.getByRole("button",{name:"查看连续对话",exact:true}).click();
  const transcript = page.getByRole("region", {name:"连续对话",exact:true});
  const previousLong = transcript.locator("article[data-author='user']").filter({ has: page.getByRole("button",{name:"查看完整提问",exact:true}) });
  await previousLong.getByRole("button",{name:"查看完整提问",exact:true}).waitFor();
  assert.equal(calls.filter(request => request.method === "history.question_body").length, 0);
  assert.equal(await previousLong.getByText(/请保留结尾/).count(), 0);
  assert.equal(await previousLong.getByRole("button",{name:"复制提问",exact:true}).count(), 0);
  const messageId = Number((await previousLong.getAttribute("id")).slice(4));
  const question = transcript.locator("#msg-" + messageId);
  await question.getByRole("button",{name:"查看完整提问",exact:true}).click();
  const original = question.locator("[data-message-copy-body]");
  await original.waitFor();
  assert.equal(await original.textContent(), longDraft);
  const originalRequest = calls.filter(request => request.method === "history.question_body");
  assert.equal(originalRequest.length, 1);
  assert.deepEqual(originalRequest[0].params, { id: messageId });
  await question.getByRole("button",{name:"复制提问",exact:true}).waitFor();
  const refreshes = calls.filter(request => request.method === "timeline").length;
  await page.evaluate(() => window.__deliveryDispatch({version:1, kind:"event", name:"timeline", data:{}}));
  await page.waitForTimeout(220);
  assert(calls.filter(request => request.method === "timeline").length > refreshes);
  assert.equal(await original.textContent(), longDraft);
  assert.equal(calls.filter(request => request.method === "history.question_body").length, 1);
  await question.getByRole("button",{name:"复制提问",exact:true}).click();
  await question.getByText("已复制",{exact:true}).waitFor({state:"attached"});
  await editor.fill("");
  await editor.focus();
  await editor.press("Control+V");
  assert.equal(await editor.inputValue(), longDraft);

  await send("打开历史");
  await history.getByRole("button",{name:/^甲{25}/}).click();
  const originalDetails = history.getByRole("button",{name:"查看完整提问",exact:true});
  await originalDetails.click();
  await history.getByText(/请保留结尾$/).waitFor();
  assert.equal(await history.locator(".history-question").textContent(), longDraft);
  console.log("PASS 历史长提问列表只读摘要、点击精确取原文；全文可复制，刷新轻量页不覆盖已展开原文");

  await history.getByRole("button",{name:"返回列表",exact:true}).click();
  await history.getByRole("button",{name:/以前的完整报告/}).click();
  const fullAnswer = history.getByRole("button",{name:"查看完整回答",exact:true});
  await fullAnswer.waitFor();
  const preview = history.locator(".history-answer");
  assert.match(await preview.textContent(), /…$/);
  assert.equal(calls.filter(request => request.method === "history.answer_body").length, 0);
  assert(!(await preview.textContent()).includes("北门保留"));
  await fullAnswer.focus();
  await fullAnswer.press("Enter");
  await history.getByText(/末尾原文：北门保留。$/).waitFor();
  assert(await preview.evaluate(el=>el===document.activeElement), "键盘查看全文后焦点进入展开的回答");
  assert.equal(await preview.textContent(), "报告正文：" + "甲".repeat(20_000) + "末尾原文：北门保留。");
  assert.equal(calls.filter(request => request.method === "history.answer_body").length, 1);
  console.log("PASS 历史长回答标出省略，按需读取原回答");



}
module.exports = { startupScene };
