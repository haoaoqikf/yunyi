const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function parallelChat(page, { calls, data, request, disconnect, reconnect, restart }) {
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
  assert.equal(await pending(first.id).count(),0,"主区只保留当前结果，其他运行可从任务面板管理");
  await pending(second.id).getByText(secondText, { exact: true }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  const footer=page.locator(".command-status");
  const inspect = footer.getByRole("button",{name:"查看任务",exact:true});
  await footer.getByText("2 项正在处理",{exact:true}).waitFor();
  await inspect.waitFor();
  assert.equal(await page.locator(".thread .command-status").count(),0);
  await businessShot(page, "T02", "concurrent-replies");
  assert.equal(await page.getByRole("button", { name: "打开任务面板", exact: true }).count(), 0);
  const board = page.getByRole("region", { name: "任务", exact: true });
  const back = page.getByRole("button", {name:"返回对话",exact:true});
  const openBoard = async () => {
    await send("看看还有哪些任务在跑");
    await board.waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
  };
  const boardSection = title => board.getByRole("region", { name: title, exact: true });
  const row = (title, prompt) => boardSection(title).getByRole("listitem").filter({ hasText: prompt });
  await inspect.click();
  await board.waitFor();
  await row("当前任务", firstQuestion).waitFor();
  await row("当前任务", secondQuestion).waitFor();
  await businessShot(page, "T02", "task-board");
  await back.click();
  assert.equal(await pending(first.id).count(),0,"主区只保留当前结果，其他运行可从任务面板管理");


  await openBoard();
  await editor.fill(draft);
  await row("当前任务", firstQuestion).waitFor();
  await disconnect();
  await board.getByText(/本地核心未连接/).waitFor();
  assert.equal(await row("当前任务", firstQuestion).getByRole("button", { name: "停止", exact: true }).isDisabled(), true);
  await businessShot(page, "A06", "disconnected");
  reconnect();
  await board.getByRole("button", { name: "重新连接", exact: true }).click();
  await row("当前任务", firstQuestion).getByRole("button", { name: "停止", exact: true }).waitFor();
  await back.click();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal(await pending(first.id).count(),0,"主区只保留当前结果，其他运行可从任务面板管理");
  await pending(second.id).getByText(secondText, { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);

  await send("汇总两条运行中的任务");
  const activeTasks = page.getByRole("region", {name:"当前任务", exact:true});
  await activeTasks.getByRole("listitem").filter({hasText:firstQuestion}).waitFor();
  await activeTasks.getByRole("listitem").filter({hasText:secondQuestion}).waitFor();
  assert.match(await activeTasks.innerText(), /执行中/);
  await page.getByText("已展示两条执行中的任务。", {exact:true}).waitFor();
  assert.equal(await activeTasks.getByRole("listitem").count(), 2, "总览查询不是第三条待办");
  const pendingLabel = "等待确认的验收委托";
  const prepared = await request({version:1, kind:"request", id:randomUUID(), method:"task.prepare",
    params:{goal:pendingLabel, directory:data}});
  assert.equal(prepared.error, undefined);
  await activeTasks.getByRole("listitem").filter({hasText:pendingLabel})
    .getByText("等待确认", {exact:true}).waitFor();
  assert.equal(await activeTasks.evaluate(section => Array.from(section.querySelectorAll("li")).every(row => {
    const label = row.querySelector("span").getBoundingClientRect();
    const meta = row.querySelector("small").getBoundingClientRect();
    return (Math.abs(meta.top - label.top) < 8 && meta.left - label.right <= 24)
      || (meta.top > label.top && Math.abs(meta.left - label.left) <= 1);
  })), true, "每个任务的状态贴近名称或在窄窗换到下一行");
  await businessShot(page, "T03", "two-concurrent-tasks");
  console.log("PASS T03 并行任务与新加入的待确认委托实时更新，总览不列自身");
  await openBoard();
  await editor.fill(draft);
  await board.getByRole("heading", { name: /件事等你确认/ }).waitFor();
  const pendingButton = row("当前任务", pendingLabel).getByRole("button", {name:"查看待确认事项"});
  await pendingButton.waitFor();
  const pendingBounds = await pendingButton.boundingBox();
  assert(pendingBounds && pendingBounds.width >= 96, "待确认文字按钮不会套用圆形发送按钮的尺寸");
  assert.equal(await board.locator("[data-slot=disclosure][data-state=open]").count(),0,"观察与近期记录默认收起");
  await businessShot(page, "T02", "task-board-attention");
  await page.setViewportSize({width:410,height:840});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),410);
  await businessShot(page, "T02", "task-board-attention-narrow");
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({colorScheme:null,reducedMotion:null});
  await row("当前任务", firstQuestion).getByRole("button", { name: "停止", exact: true }).click();
  await board.getByText("近期记录",{exact:false}).first().click();
  await row("近期运行", firstQuestion).getByText("已停止", { exact: true }).waitFor();

  await back.click();
  await pending(first.id).waitFor({ state: "detached" });
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  const stopped = page.locator(`#reply-in-progress-${first.id}[data-status='回答中断']`);
  await stopped.getByText(firstText, { exact: true }).waitFor();
  assert.equal(await stopped.getByRole("button", { name: "停止", exact: true }).count(), 0);
  const finished = page.locator("article[data-author='assistant'][data-status='完成']").filter({ has: page.getByText(secondText, { exact: true }) });
  await finished.waitFor();
  assert.equal(await finished.evaluate(node => node.previousElementSibling?.id), "msg-" + second.id);
  await openBoard();
  await board.getByText("近期记录",{exact:false}).first().click();
  assert.equal(await row("近期运行", secondQuestion).count(), 0, "纯文字问答不进入已完成任务");
  await back.click();
  await editor.fill(draft);
  assert.equal(await stopped.evaluate(node => node.previousElementSibling?.id), "msg-" + first.id);
  assert.equal(await editor.inputValue(), draft);
  assert.equal((await timeline()).streams.length, 0);
  assert.deepEqual(calls.filter(call => call.method === "chat.stop").map(call => call.params.question), [first.id]);
  await inspect.waitFor({ state: "detached" });
  await businessShot(page, "T02", "one-stopped-one-finished");
  await page.getByRole("button", {name:"返回现场",exact:true}).click();
  assert.equal(calls.filter(call => call.method === "chat.send").length, 3);
  console.log("PASS 两条独立任务真实并发，断线恢复各自快照，只停止甲、乙完成并回到各自原问题");

  const retryPrompt = "验证原问题重试";
  await send(retryPrompt);
  const retryQuestion = page.locator('article[data-result="action"][data-status="失败"]').filter({
    has: page.getByRole("button",{name:"重试",exact:true}),
  });
  const retryButton = retryQuestion.getByRole("button", {name:"重试", exact:true});
  await retryButton.waitFor();
  await businessShot(page, "A06", "retryable-model-failure");
  const originalId = await retryQuestion.getAttribute("id");
  await retryButton.click();
  const recovered = inbox.getByText("同一个问题已重新回答。", {exact:true});
  await recovered.waitFor();
  assert.equal((await timeline()).messages.filter(message=>message.body===retryPrompt).length,1,
    "重试不得新增第二条原问题");
  assert.equal((await timeline()).messages.find(message=>message.body==="同一个问题已重新回答。").reply_to,
    Number(originalId.slice(4)));
  assert.equal(await retryButton.count(), 0);
  assert.equal(calls.filter(call => call.method === "chat.retry").at(-1).params.id, Number(originalId.slice(4)));
  await businessShot(page, "A06", "successful-retry-original-question");
  console.log("PASS A06 HTTP 失败后可重试；回复落回原问题，不生成重复提问");
  const crashPrompt = "模拟核心意外退出";
  await send(crashPrompt);
  await inbox.getByText("中断测试已开始。", { exact: true }).waitFor();
  await openBoard();
  await row("当前任务", crashPrompt).waitFor();
  await restart({ crash: true });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await openBoard();
  await row("未完成任务", crashPrompt).getByText("已中断", { exact: true }).waitFor();
  assert.equal(await row("当前任务", crashPrompt).count(), 0);
  assert.equal(await row("未完成任务", crashPrompt).getByRole("button", { name: "停止", exact: true }).count(), 0);
  assert.equal(fs.readFileSync(path.join(data, "parallel-crash-probe"), "utf8"), "requested\n");
  console.log("PASS 任务面板热重连后继续显示实时状态、独立停止；核心强制退出后显示已中断且不重放");

  // Inject transport faults around the real core's durable registration:
  // one before submit, the other after processing but before the UI gets a reply.
  await page.evaluate(() => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    let failBefore = true;
    let unconfirmed;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const packet = args?.request;
      if (packet?.method === "chat.submission_status" && packet.params.submission_id === unconfirmed)
        throw Error("controlled failure checking receipt");
      if (cmd !== "core_request" || packet.method !== "chat.send" || !packet.params.submission_id)
        return invoke(cmd, args);
      if (packet.params.text === "查看当前授权" && failBefore) {
        failBefore = false;
        throw Error("controlled failure before delivery");
      }
      const response = await invoke(cmd, args);
      if (packet.params.text === "查看你的权限") {
        unconfirmed = packet.params.submission_id;
        throw Error("controlled failure after reply");
      }
      return response;
    };
  });
  await send("并行处理：\n- 查看你的权限\n- 查看当前授权");
  const recovery = page.getByRole("region", {name:"并行提交状态"});
  const unknown = recovery.getByRole("listitem").filter({hasText:"查看当前授权"});
  const delivered = recovery.getByRole("listitem").filter({hasText:"查看你的权限"});
  await unknown.getByText(/未登记/).waitFor();
  await delivered.getByText(/待核对/).waitFor();
  const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem("yunyi:parallel-submission")));
  assert.equal((await timeline()).messages.filter(row => row.role === "用户" && row.body === "查看当前授权").length, 0);
  assert.equal((await timeline()).messages.filter(row => row.role === "用户" && row.body === "查看你的权限").length, 1);
  assert.equal(await delivered.getByRole("button", {name:"仅重试这条"}).count(), 0);
  await editor.fill("这条新草稿不能被恢复任务覆盖");
  await page.reload();
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await delivered.getByRole("button", {name:"核对登记"}).click();
  await delivered.getByText(/已登记/).waitFor();
  assert.equal(await delivered.getByRole("button", {name:"仅重试这条"}).count(), 0);
  await unknown.getByRole("button", {name:"仅重试这条"}).click();
  await recovery.waitFor({state:"detached"});
  assert.equal(await editor.inputValue(),"这条新草稿不能被恢复任务覆盖");
  for (const actual of before) {
    const sent = calls.filter(call => call.method === "chat.send" && call.params.text === actual.text);
    assert.equal(sent.at(-1).params.submission_id, actual.key);
    const duplicate = await request({version:1,kind:"request",id:randomUUID(),method:"chat.send",
      params:{text:actual.text,submission_id:actual.key}});
    assert.equal(duplicate.error, undefined);
    assert.equal((await timeline()).messages.filter(row => row.role === "用户" && row.body === actual.text).length,1);
  }
  console.log("PASS 并行提交缺失前置回执可刷新后仅重试一条；已登记却丢回执可查证，同编号重试不重复登记");

}

module.exports = { parallelChat };
