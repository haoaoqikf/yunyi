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

}
module.exports = { startupScene };
