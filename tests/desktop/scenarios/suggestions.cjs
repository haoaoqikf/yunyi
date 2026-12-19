const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

async function suggestions(page, { calls, data, events, python }) {
  page.setDefaultTimeout(18000);
  const editor = page.getByRole("textbox", { name: "消息" });
  const sent = () => calls.filter(({ method }) => method === "chat.send").map(({ params }) => params.text);
  const send = async (prompt, reply) => {
    await editor.fill(prompt);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await editor.press("Enter");
    await page.getByText(reply, { exact: true }).waitFor();
  };

  const board = page.getByRole("region", { name: "后台任务", exact: true });
  const request = async (method, params = {}) => page.evaluate(async ({method, params}) => {
    const response = await window.__TAURI_INTERNALS__.invoke("core_request", {
      request: {version: 1, kind: "request", id: crypto.randomUUID(), method, params},
    });
    if (response.error) throw new Error(response.error);
    return response.result;
  }, {method, params});
  const show = async (command = "查看后台任务") => {
    await editor.fill(command);
    await editor.press("Enter");
    await board.getByRole("heading", {name:"后台任务", exact:true}).waitFor();
  };
  const close = async () => {
    await page.getByRole("button", { name: "返回对话", exact: true }).first().click();
    await board.waitFor({state:"detached"});
  };
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await show();
  await board.getByText(/还没有后台任务/).waitFor();
  assert.equal(sent().length, 0, "打开空工作台不发模型请求");
  await close();
  await send("看看本机当前内存占用", "本机物理内存占用 64%。");
  await send("本机内存连续 3 次超过 90% 时提醒我，恢复到 80% 后留下记录。", "内存观察已登记。");
  assert.match(sent()[1], /连续 3 次超过 90%/);
  const status = page.getByRole("group", {name:"指令状态", exact:true});
  await status.getByText("已交给后台", {exact:true}).waitFor();
  await status.getByRole("button", {name:"查看进度", exact:true}).waitFor();
  assert.equal(await status.getByRole("button", {name:"立即运行"}).count(), 0, "指令区只显示登记反馈和管理入口");
  await show("请帮我查看后台任务");
  assert.equal(sent().length, 2, "查看任务不写入聊天、不调用模型");
  assert.equal(await page.getByRole("complementary", {name:"发现", exact:true}).count(), 0);
  const task = board.getByRole("article", { name: "电脑物理内存观察", exact: true });
  await task.getByText(/启用.*每 1 小时.*系统通知/).waitFor();
  await task.getByText(/下次：.+上次：未运行/).waitFor();
  await task.getByRole("button", {name:"运行记录", exact:true}).click();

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
  await task.getByText(/当前使用率：93%；阈值：90%/).waitFor({timeout:12000});
  const reminder = events.find(({name}) => name === "reminder");
  assert.ok(reminder && Number.isInteger(reminder.data.message));
  await page.evaluate(data => window.__deliveryDispatch(data, "open-reminder"), reminder.data);
  await board.waitFor({state:"detached"});
  await page.getByText("「电脑物理内存观察」检测到异常。当前使用率：93%；阈值：90%", {exact:true}).waitFor();
  assert.equal(events.filter(({ name }) => name === "reminder").length, 1);
  await page.getByRole("button", {name:"查看监控任务", exact:true}).click();
  await task.getByText(/当前使用率：93%；阈值：90%/).waitFor();
  sample("r1", "2026-12-04T05:05:00Z", "recovered", 77);
  await task.getByRole("button", { name: "立即运行" }).click();
  await task.getByText(/当前使用率：77%；阈值：90%/).waitFor({timeout:12000});
  await task.getByText(/上次：完成/).waitFor();
  await page.evaluate(() => {
    const tauri = window.__TAURI_INTERNALS__;
    const invoke = tauri.invoke;
    tauri.invoke = (cmd, args) => {
      if (cmd === "core_request" && args.request.method === "background.get") {
        return Promise.reject(new Error("验收：记录暂时无法读取"));
      }
      return invoke(cmd, args);
    };
    window.__resumeBackgroundReads = () => { tauri.invoke = invoke; };
  });
  const readFailure = task.getByRole("status").filter({hasText:"验收：记录暂时无法读取"});
  try {
    await readFailure.waitFor();
    assert(await task.getByText(/当前使用率：77%；阈值：90%/).isVisible(),
      "暂时读取失败不能把上次成功加载的观察结果藏起来");
    assert(await task.getByRole("list", {name:"最近运行",exact:true}).isVisible());
    assert.match(await readFailure.innerText(), /仍显示上次记录/);
    assert(await task.getByRole("button", {name:"停止计划",exact:true}).isDisabled(),
      "只读旧快照期间不可停止计划");
    await readFailure.getByRole("button",{name:"重试读取",exact:true}).waitFor();
    await businessShot(page,"T04","history-retry");
  } finally {
    await page.evaluate(() => window.__resumeBackgroundReads());
  }
  const retryRead = readFailure.getByRole("button",{name:"重试读取",exact:true});
  if (await retryRead.isVisible()) await retryRead.click();
  await readFailure.waitFor({state:"hidden"});
  assert(await task.getByText(/当前使用率：77%；阈值：90%/).isVisible());
  assert(await task.getByRole("button", {name:"停止计划",exact:true}).isEnabled());
  await businessShot(page, "T04", "background-workspace");
  const size = page.viewportSize();
  await page.setViewportSize({width:390,height:825});
  await page.emulateMedia({colorScheme:"dark"});
  assert.ok(await board.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "窄窗不应横向溢出");
  await businessShot(page, "T04", "background-workspace-dark-narrow");
  await page.emulateMedia({colorScheme:"light"});
  if (size) await page.setViewportSize(size);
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
  const taskId = entries[0];
  await close();
  assert.equal((await request("background.get", {id:taskId})).state, "启用", "关闭工作台不停止任务");
  await show("查看定时任务");
  await task.getByRole("button", { name: "暂停", exact: true }).click();
  await task.getByText(/暂停.*每 1 小时/).waitFor();
  assert.equal(await task.getByRole("button", {name:"立即运行", exact:true}).isDisabled(), true);
  await task.getByRole("button", { name: "恢复", exact: true }).click();
  await task.getByText(/启用.*每 1 小时/).waitFor();
  fs.writeFileSync(input, JSON.stringify({kind:"failed"}));
  await task.getByRole("button", {name:"立即运行", exact:true}).click();
  await task.getByText(/上次：失败/).waitFor();
  await task.getByRole("button", {name:"运行记录", exact:true}).click();
  await task.getByText(/脚本报告采集失败/).waitFor();
  assert.equal(events.filter(({name}) => name === "reminder").length, 1);
  await editor.fill("草稿不能被覆盖");
  assert.equal(await task.getByRole("button",{name:"修改任务",exact:true}).isDisabled(),true);
  await editor.clear();
  await close();
  const fromReminder = page.getByRole("button", {name:"查看监控任务", exact:true});
  await fromReminder.focus();
  await fromReminder.press("Enter");
  await task.getByRole("button",{name:"修改任务",exact:true}).press("Enter");
  await board.waitFor({state:"detached"});
  assert.match(await editor.inputValue(), new RegExp("修改后台任务.*" + taskId));
  assert.equal(await editor.evaluate(el => document.activeElement === el), true,
    "从提醒入口打开任务再选择修改，焦点应在已填好的输入框，不应回到提醒按钮");
  await page.keyboard.type("把阈值调到 85%");
  assert.match(await editor.inputValue(), /：把阈值调到 85%$/);
  assert.equal(sent().length, 2, "修改入口只能填草稿，不能自动提交");
  await editor.clear();
  console.log("PASS 工作台独立打开，能运行、暂停、恢复、定位通知样本；关闭不停止任务，修改只填草稿");

  await send("做一个内存监控，使用率超80%告诉我。", "已登记内存阈值监控，每分钟检查一次。");
  await show();
  const pressure = board.getByRole("article", { name: "物理内存 80% 监控", exact: true });
  await pressure.getByText(/启用.*每 1 分钟/).waitFor();
  await pressure.getByText("首次采样：完成", {exact:true}).waitFor();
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
  await task.getByRole("button", { name: "运行记录", exact: true }).click();
  await task.getByRole("button", { name: "停止计划", exact: true }).click();
  await task.getByText(/已停止.*每 1 小时/).waitFor();
  assert.equal((await request("background.get", {id:monitors[0]})).state, "启用", "只改变选中的计划");
  assert.equal((await request("background.get", {id:taskId})).state, "已停止");
  await close();
  console.log("PASS 默认每分钟检查，错误计划由模型重试，首采与启用分离；停止计划不影响其他任务");

  // Simulate opening a machine three hours after the daily occurrence without waiting in real time.
  // SQLite, scheduler, timeline refresh, and the rendered card all use production paths.
  const seeded = spawnSync(python, ["-X", "utf8", "-c", [
    "import json, sqlite3, sys",
    "from datetime import datetime, timedelta, timezone",
    "due = (datetime.now(timezone.utc) - timedelta(hours=3)).replace(second=0, microsecond=0)",
    "schedule = {'kind':'daily','time':due.strftime('%H:%M'),'zone':'UTC'}",
    "with sqlite3.connect(sys.argv[1]) as db:",
    "    db.execute(\"INSERT INTO background_task (id,name,script,digest,schedule,timeout,delivery,due,state,revision) VALUES ('missed-daily','错过的每日简报','unused.ps1','fixture',?,120,'notification',?,'启用',1)\", (json.dumps(schedule), due.isoformat()))",
    "print(json.dumps({'missed':due.isoformat(), 'next':(due+timedelta(days=1)).isoformat()}))",
  ].join("\n"), path.join(data, "yunyi.sqlite3")], { encoding: "utf8" });
  assert.equal(seeded.status, 0, seeded.stderr || String(seeded.error));
  const dates = JSON.parse(seeded.stdout);
  const reminders = events.filter(event => event.name === "reminder").length;
  await show();
  const skipped = board.getByRole("article", { name: "错过的每日简报", exact: true });
  await skipped.getByText(/最近错过：.+ · 超过补跑时限，未执行/).waitFor();
  await skipped.getByText(/下次：.+ · 上次：未运行/).waitFor();
  const aftermath = await request("background.get", { id: "missed-daily" });
  assert.equal(aftermath.last_missed, dates.missed);
  assert.equal(aftermath.due, dates.next);
  assert.deepEqual(aftermath.runs, []);
  assert.equal(events.filter(event => event.name === "reminder").length, reminders);
  console.log("PASS 错过的每日计划在任务卡记录本次未执行和下次时间，不生成运行或通知");
}
module.exports = { suggestions };
