const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

async function workflowRecovery(page, {calls, request}) {
  page.setDefaultTimeout(18000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const send = page.getByRole("button", {name:"发送",exact:true});
  const attachments = page.locator('input[type=file][accept*="csv"]');
  const connected = () => page.getByText("本地核心已连接", {exact:true}).waitFor();
  const ask = async (text) => { await editor.fill(text); await editor.press("Enter"); };
  await connected();

  const compound = "找一下之前聊的英伟达，再跟微软对比";
  const began = calls.length;
  await ask(compound);
  await page.getByText("已保留查找历史和对比的两个要求。", {exact:true}).waitFor();
  assert(calls.slice(began).some(call => call.method === "chat.send" && call.params.text === compound));
  assert(!calls.slice(began).some(call => call.method === "history.search"));
  await ask("打开历史");
  await page.getByRole("searchbox", {name:"搜索历史"}).waitFor();
  await page.getByRole("button", {name:/之前聊的英伟达/}).first().waitFor();
  assert(calls.some(call => call.method === "history.search"));
  await page.getByRole("button", {name:"返回对话",exact:true}).click();
  console.log("PASS 复合历史指令整句交付；纯历史仍走本地");

  await ask("请同时读取以下两个公开网址。\n甲：https://example.invalid/a\n乙：https://example.test/b");
  const webOutcome = page.getByRole("button", {name:"核实 0 个来源，另 2 个网页未读到",exact:true});
  await webOutcome.waitFor();
  assert.equal(await page.getByText(/域名解析失败/).count(),0);
  await webOutcome.press("Enter");
  await page.getByRole("list", {name:"未读到的原因"}).getByText("域名解析失败：2 个",{exact:true}).waitFor();
  console.log("PASS 联网未读到正文时就地提示，展开可区分原因");

  const csv = {
    name:"恢复验收.csv",mimeType:"text/csv",
    buffer:Buffer.from("地区,销售额\n华东,120\n华北,80\n华东,150\n"),
  };
  await attachments.setInputFiles([csv]);
  await page.getByRole("button",{name:"移除 恢复验收.csv",exact:true}).waitFor();
  await editor.fill("分析这份销售数据");
  await page.reload();
  await connected();
  const reminder=page.getByRole("button",{name:"移除待重新选择的 恢复验收.csv",exact:true});
  await reminder.waitFor();
  assert.equal(await editor.inputValue(),"分析这份销售数据");
  assert.equal(await send.isDisabled(),true,"缺附件时不得仅发草稿文字");
  const sentCount = calls.filter(call=>call.method==="chat.send").length;
  await editor.press("Enter");
  assert.equal(calls.filter(call=>call.method==="chat.send").length,sentCount);
  const metadata=await page.evaluate(()=>sessionStorage.getItem("yunyi:composer-attachment-names"));
  assert.deepEqual(JSON.parse(metadata), [{kind:"analysis",name:csv.name,size:csv.buffer.length}]);
  await attachments.setInputFiles([csv]);
  await page.getByRole("button",{name:"移除 恢复验收.csv",exact:true}).waitFor();
  assert.equal(await reminder.count(),0);
  assert.equal(await send.isEnabled(),true);

  // A user can choose to discard the pending file instead of reselecting it.
  await page.reload();
  await connected();
  await reminder.click();
  assert.equal(await send.isEnabled(),true);
  assert.equal(await editor.inputValue(),"分析这份销售数据");
  await attachments.setInputFiles([csv]);
  await page.getByRole("button",{name:"移除 恢复验收.csv",exact:true}).waitFor();
  await editor.press("Enter");
  const ws=page.getByRole("region",{name:"数据分析工作空间"});
  await ws.getByText(/恢复验收.csv.*3 \/ 3 行/).first().waitFor();
  await ask("筛选 地区=华东");
  const filtered=ws.getByText(/恢复验收.csv.*2 \/ 3 行/).first();
  await filtered.waitFor();
  const liveWorkspace=await ws.elementHandle();
  console.log("PASS 附件恢复提示、Enter 防误送、重选与显式移除");

  const question="顺便解释一下为什么统计周期要一致？";
  await ask(question);
  const follow=ws.getByRole("region",{name:"当前追问"});
  await follow.getByText(/供应商返回 HTTP 400/).waitFor();
  const state=await request({version:1,kind:"request",id:randomUUID(),method:"timeline",params:{}});
  const original=state.result.messages.find(message=>message.role==="用户" && message.body===question);
  assert(original && original.status === "失败");
  await follow.getByRole("button",{name:"重试当前追问"}).click();
  await follow.getByText("已在原筛选条件下补齐这条追问。",{exact:true}).waitFor();
  assert(await filtered.isVisible());
  assert(await liveWorkspace.evaluate(node=>node.isConnected && !node.closest("[hidden]")));
  const retried=calls.filter(call=>call.method==="chat.retry");
  assert.equal(retried.length,1);
  assert.equal(retried[0].params.id,original.id);
  assert.equal(calls.filter(call=>call.method==="chat.send" && call.params.text===question).length,1);
  console.log("PASS 工作台就地重试原问题，同一组件和筛选保持");
}

module.exports = {workflowRecovery};
