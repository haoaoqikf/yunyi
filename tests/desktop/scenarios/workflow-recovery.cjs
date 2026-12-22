const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

async function workflowRecovery(page, {calls, holdResponse, request}) {
  page.setDefaultTimeout(18000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const send = page.getByRole("button", {name:"发送",exact:true});
  const attach = page.getByRole("button", {name:"添加图片或分析文件",exact:true});
  async function chooseFiles(files, keyboard = false) {
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      keyboard ? attach.press("Enter") : attach.click(),
    ]);
    assert(chooser.isMultiple());
    await chooser.setFiles(files);
  }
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
  const webOutcome = page.getByRole("button", {name:"未核实到来源，2 个网页未读到",exact:true});
  await webOutcome.waitFor();
  assert.equal(await page.getByText(/域名解析失败/).count(),0);
  await webOutcome.press("Enter");
  await page.getByRole("list", {name:"未读到的原因"}).getByText("域名解析失败：2 个",{exact:true}).waitFor();
  console.log("PASS 联网未读到正文时就地提示，展开可区分原因");

  const csv = {
    name:"恢复验收.csv",mimeType:"text/csv",
    buffer:Buffer.from("地区,销售额\n华东,120\n华北,80\n华东,150\n"),
  };
  await editor.fill("分析这份销售数据");
  await chooseFiles([]);
  assert.equal(await editor.inputValue(),"分析这份销售数据");
  assert.equal(await page.locator(".attachment-draft").count(),0);
  await chooseFiles([csv]);
  await page.getByRole("button",{name:"移除 恢复验收.csv",exact:true}).waitFor();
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
  await chooseFiles([csv], true);
  await page.getByRole("button",{name:"移除 恢复验收.csv",exact:true}).waitFor();
  assert.equal(await reminder.count(),0);
  assert.equal(await send.isEnabled(),true);

  // A user can choose to discard the pending file instead of reselecting it.
  await page.reload();
  await connected();
  await editor.evaluate(el => { el.setSelectionRange(2, 5); });
  const beforeRemove = calls.filter(call=>call.method==="chat.send").length;
  await reminder.focus();
  await reminder.press("Enter");
  assert(await editor.evaluate(el => el === document.activeElement),
    "用键盘移除唯一待重选附件，焦点应回到草稿输入框");
  assert.deepEqual(await editor.evaluate(el => [el.selectionStart, el.selectionEnd]),[2,5]);
  assert.equal(await send.isEnabled(),true);
  assert.equal(await editor.inputValue(),"分析这份销售数据");
  await chooseFiles([csv]);
  const attached = page.getByRole("button",{name:"移除 恢复验收.csv",exact:true});
  await attached.press("Space");
  await attached.waitFor({state:"detached"});
  assert(await editor.evaluate(el=>el===document.activeElement), "用空格移除实际附件后可继续编辑");
  assert.equal(await editor.inputValue(),"分析这份销售数据");
  assert.equal(calls.filter(call=>call.method==="chat.send").length,beforeRemove);
  await chooseFiles([csv]);
  await attached.waitFor();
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
  const retry=follow.getByRole("button",{name:"重试当前追问"});
  const retryResponse=holdResponse(packet=>packet.method==="chat.retry" && packet.params.id===original.id,
    {holdEvents:true});
  try {
    await retry.focus();
    await retry.press("Enter");
    await retryResponse.arrived;
    assert.equal(await retry.isDisabled(),true,"核心回包尚未返回时，应明确禁止重复重试");
    assert.equal(await follow.getByRole("status").filter({hasText:"正在重试…"}).count(),1,
      "核心回包尚未返回时，应有就地的可读进度");
    assert.equal(await editor.evaluate(input=>document.activeElement===input),true,
      "追问重试不妨碍键盘继续编辑");
    assert(await filtered.isVisible());
  } finally { retryResponse.release(); }
  await follow.getByText("已在原筛选条件下补齐这条追问。",{exact:true}).waitFor();
  assert.equal(await follow.getByText("正在重试…",{exact:true}).count(),0);
  assert(await filtered.isVisible());
  assert(await liveWorkspace.evaluate(node=>node.isConnected && !node.closest("[hidden]")));
  const retried=calls.filter(call=>call.method==="chat.retry");
  assert.equal(retried.length,1);
  assert.equal(retried[0].params.id,original.id);
  assert.equal(calls.filter(call=>call.method==="chat.send" && call.params.text===question).length,1);
  console.log("PASS 工作台就地重试原问题，同一组件和筛选保持");

  const interruptedQuestion = "再解释一下样本范围为什么要一致？";
  await ask(interruptedQuestion);
  const partial = follow.getByText("这段来自断线前已经收到的内容。", {exact:true});
  await partial.waitFor();
  let interrupted;
  for (let attempt = 0; attempt < 80; attempt++) {
    const cutoff = await request({version:1,kind:"request",id:randomUUID(),method:"timeline",params:{}});
    interrupted = cutoff.result.messages.find(message=>message.role==="用户" && message.body===interruptedQuestion);
    if (interrupted?.status === "失败") break;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.equal(interrupted?.status, "失败");
  assert.equal(interrupted.detail.partial?.body, "这段来自断线前已经收到的内容。");
  await retry.waitFor({timeout:3500}).catch(() => assert.fail("追问返回部分结果后失败，必须能在原处重试"));
  await retry.focus();
  await retry.press("Enter");
  await follow.getByText("已补齐上次断线后的完整结论。",{exact:true}).waitFor();
  assert.equal(await partial.count(),0);
  assert(await filtered.isVisible());
  assert.equal(calls.filter(call=>call.method==="chat.retry" && call.params.id===interrupted.id).length, 1);
  console.log("PASS 真实流式连接中断后保留半成品，并在工作台内重试原追问");

  const originalText = "附注：旧说明；单位是元。";
  const clipText = "请核对这张图里的两笔金额";
  const expected = `附注：${clipText}；单位是元。`;
  await editor.fill(originalText);
  const beforePaste = calls.filter(call=>call.method==="chat.send").length;
  await editor.evaluate((node, text) => {
    node.setSelectionRange("附注：".length, "附注：旧说明".length);
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const pixels = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iRXcAAAAASUVORK5CYII="), char=>char.charCodeAt(0));
    data.items.add(new File([pixels], "图文核对.png", {type:"image/png"}));
    node.dispatchEvent(new ClipboardEvent("paste", {clipboardData:data,bubbles:true,cancelable:true}));
  },clipText);
  await page.getByRole("button",{name:"移除 图文核对.png",exact:true}).waitFor();
  assert.equal(await editor.inputValue(),expected);
  assert.equal(await editor.evaluate(node=>node.selectionStart),"附注：".length+clipText.length);
  assert.equal(calls.filter(call=>call.method==="chat.send").length,beforePaste,"图文粘贴只进入草稿");
  await editor.press("Enter");
  await page.waitForTimeout(200);
  const mixed = calls.filter(call=>call.method==="chat.send").at(-1);
  assert.equal(mixed.params.text,expected);
  assert.equal(mixed.params.attachments?.[0]?.name,"图文核对.png");
  console.log("PASS 图片和文字同次粘贴：选区按原意替换，检查后同一条请求发送");

  const quickText = "并排核对这两张截图";
  await editor.fill(quickText);
  const beforeQuick = calls.filter(call=>call.method==="chat.send").length;
  await editor.evaluate(node => {
    const read = FileReader.prototype.readAsDataURL;
    const readers = [];
    window.__pendingAttachmentReaders = readers;
    window.__restoreAttachmentReaders = () => { FileReader.prototype.readAsDataURL = read; };
    FileReader.prototype.readAsDataURL = function(file) { readers.push(() => read.call(this, file)); };
    const pixels = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iRXcAAAAASUVORK5CYII="), char=>char.charCodeAt(0));
    for (const name of ["快速截图甲.png", "快速截图乙.png"]) {
      const data = new DataTransfer();
      data.items.add(new File([pixels], name, {type:"image/png"}));
      node.dispatchEvent(new ClipboardEvent("paste", {clipboardData:data,bubbles:true,cancelable:true}));
    }
  });
  try {
    await page.waitForFunction(() => window.__pendingAttachmentReaders.length === 1);
    assert.equal(await send.isDisabled(),true);
    await editor.press("Enter");
    assert.equal(calls.filter(call=>call.method==="chat.send").length,beforeQuick);
    await page.evaluate(() => window.__pendingAttachmentReaders.shift()());
    await page.getByRole("button",{name:"移除 快速截图甲.png",exact:true}).waitFor();
    await page.waitForFunction(() => window.__pendingAttachmentReaders.length === 1);
    assert.equal(await send.isDisabled(),true,"第一张完成后仍等待第二张");
    await editor.press("Enter");
    assert.equal(calls.filter(call=>call.method==="chat.send").length,beforeQuick);
    await page.evaluate(() => window.__pendingAttachmentReaders.shift()());
    await page.getByRole("button",{name:"移除 快速截图乙.png",exact:true}).waitFor();
  } finally {
    await page.evaluate(() => window.__restoreAttachmentReaders());
  }
  await editor.press("Enter");
  await page.waitForTimeout(200);
  const quick = calls.filter(call=>call.method==="chat.send").at(-1);
  assert.equal(quick.params.text,quickText);
  assert.deepEqual(quick.params.attachments?.map(({name})=>name),["快速截图甲.png","快速截图乙.png"]);
  console.log("PASS 快速连续粘贴排队读取，全部读完前两次回车都防止误发");


}

module.exports = {workflowRecovery};
