/** Actual desktop, strict protocol, Python subprocess, and an isolated project. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { businessShot } = require("../support/business-evidence.cjs");

exports.railReview = async function railReview(page, { files, request, restart }) {
  page.setDefaultTimeout(18000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const marks = new Set();
  const [original, variant] = [files.slice(0, 3), files.slice(3)];
  const verified = (...numbers) => numbers.forEach(n => marks.add(n));
  const rpc = async (method, params = {}) => {
    const packet = await request({ version: 1, kind: "request", id: crypto.randomUUID(), method, params });
    assert.equal(packet.error, undefined, JSON.stringify(packet));
    return packet.result;
  };
  const get = async (id, version) => (await rpc("structured.get", { id, ...(version ? {version} : {}) })).structuredAnalyses[0];
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const send = async text => { await editor.fill(text); await editor.press("Enter"); };
  const workspace = page.getByRole("region", { name: "数据分析工作空间" });
  const table = workspace.getByRole("table", { name: "分析结果" });
  const row = key => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: key, exact: true }) });
  const cell = (key, name) => row(key).getByRole("cell", { name, exact: true });
  const until = async fn => {
    for (let i = 0; i < 140; i++) {
      const result = await fn();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error("等待业务状态超时");
  };
  const digest = name => crypto.createHash("sha256").update(fs.readFileSync(name)).digest("hex");
  const before = original.map(digest);
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(original);
  const startAt = Date.now();
  await send("开展云岭铁路演练");
  await workspace.getByText(/320 公里 · 14 站 · 8 标段/).waitFor();
  const initialVisibleMs = Date.now() - startAt;
  const first = (await rpc("timeline")).structuredAnalyses[0];
  assert.equal(first.version, 1);
  assert.equal(first.rows.length, 8);
  assert.equal(new Set(first.rows.map(r => r.key)).size, 8);
  assert.equal(first.state.approvedSHA, before[1]);
  assert.notEqual(before[1], before[2]);
  verified(2,12,13,60);

  await page.getByRole("button", {name: "返回对话", exact: true}).first().click();
  await workspace.waitFor({state: "hidden"});
  await page.getByRole("button", {name: "打开结构化分析", exact: true}).last().click();
  await cell("P04", "0 天").waitFor();
  assert.deepEqual(await get(first.id), first);

  await row("P04").getByRole("button", { name: "核对" }).click();
  const panel = page.getByRole("complementary", { name: "分析依据", exact: true });
  const signed = panel.locator("[data-slot=disclosure]").filter({ hasText: "批准图纸" });
  await signed.locator(".disclosure-trigger").click();
  await signed.getByRole("button", { name: "打开对应原件" }).click();
  const pdf = page.getByRole("complementary", { name: "图纸.pdf 资源面板", exact: true });
  await pdf.getByText("2 / 2", { exact: true }).waitFor();
  assert(await pdf.locator("canvas").isVisible());
  // Exact PDF page verified; contract-table row navigation remains partial (17).

  await send("录入停工事件 E-04 来源 业主");
  await cell("P04", "21 天").waitFor();
  await cell("P05", "21 天").waitFor();
  await pdf.getByText("2 / 2", { exact: true }).waitFor();
  const blocked = await get(first.id);
  const notices = workspace.getByRole("complementary", { name: "待处理的变更", exact: true });
  await send("录入停工事件 E-04 来源 施工日报");
  await notices.getByText(/业主、施工日报/).waitFor();
  assert.equal(await notices.getByText("P04 工点停工", { exact: true }).count(), 1);
  const merged = await get(first.id);
  assert.equal(merged.version, blocked.version + 1);
  const repeat = await rpc("chat.send", {text: "录入停工事件 E-04 来源 施工日报", structured_id: first.id});
  assert.equal(repeat.unchanged, true, "同一来源重复递送不能凭空生成修订");
  assert.equal((await get(first.id)).version, merged.version);
  verified(71,74,76);

  await send("模拟分段移交");
  await cell("P04", "8 天").waitFor();
  const proposed = await get(first.id);
  assert.equal(proposed.state.criticalOffset, 8);
  assert.equal(blocked.state.criticalOffset - proposed.state.criticalOffset, 13);
  assert.deepEqual(proposed.rows.filter(r => !["P04","P05"].includes(r.key)),
    first.rows.filter(r => !["P04","P05"].includes(r.key)));
  assert.deepEqual(await get(first.id, 1), first);
  assert.equal(proposed.state.scheduleApproved, false);
  verified(78,79);

  await workspace.getByRole("button", { name: "只批准进度", exact: true }).click();
  await workspace.getByText(/进度已批准，费用待审，未付款/).waitFor();
  const approved = await get(first.id);
  assert.equal(approved.state.scheduleApproved, true);
  assert.equal(approved.state.costApproved, false);
  const stale = await request({ version: 1, kind: "request", id: crypto.randomUUID(), method: "structured.action",
    params: { id: first.id, version: proposed.version, action: "approve_schedule", payload: { plan: "staged_handover" } } });
  assert(stale.error && JSON.stringify(stale.error).includes("已更新"));
  assert.equal((await get(first.id)).version, approved.version);
  const payment = await request({version: 1, kind: "request", id: crypto.randomUUID(), method: "structured.action",
    params: { id: first.id, version: approved.version, action: "approve_payment", payload: {} }});
  assert(payment.error);
  assert.equal((await get(first.id)).state.costApproved, false);
  verified(85,86,87,105);

  await send("上传整改佐证");
  await cell("P04", "待复验").waitFor();
  await cell("P05", "联调条件未满足").waitFor();
  const evidence = await get(first.id);
  assert.equal(evidence.state.commissioningReady, false);
  verified(69,93,95);
  await send("录入正式复验签认");
  await cell("P04", "复验已签认").waitFor();
  await cell("P05", "可进入下一演练阶段").waitFor();
  const latest = await get(first.id);
  assert.equal(latest.state.commissioningReady, true);
  assert.equal(latest.state.costApproved, false);
  verified(96);

  const link = workspace.getByRole("link", {name: "下载分析与建议"});
  await link.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const saved = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.equal(saved.version, latest.version);
  assert.deepEqual(saved.rows, latest.rows);
  assert.deepEqual(saved.state, latest.state);
  assert.deepEqual(saved.drafts, latest.drafts);
  assert.deepEqual(original.map(digest), before);
  verified(90,115);
  await businessShot(page, "S04", "rail-revision-approved-evidence");

  await send("开始受控慢计算");
  const interrupted = await until(async () => {
    const snapshot = await get(first.id);
    return snapshot.version === latest.version + 1 && snapshot.status === "loading" && snapshot;
  });
  await editor.fill("待补说明：不提交草稿");
  const restartAt = Date.now();
  await restart({ crash: true });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const restartVisibleMs = Date.now() - restartAt;
  assert.equal(await editor.inputValue(), "待补说明：不提交草稿");
  const recovered = await get(first.id);
  assert.equal(recovered.version, interrupted.version);
  assert.equal(recovered.status, "failed");
  assert.equal(recovered.export, undefined);
  assert.deepEqual(await get(first.id, latest.version), latest);
  const history = await rpc("history.inspect", { kind: "structured", id: first.id });
  assert.match(history.historyDetail.items[0].answer, /上次计算未完成/, "历史正文必须和重启后的状态一致");
  verified(104,108,110);
  if (!(await workspace.isVisible())) {
    await send("查看历史记录");
    const historyPanel = page.getByRole("region", { name: "历史记录"});
    await historyPanel.getByRole("button").filter({hasText: "开展云岭铁路演练"}).first().click();
    await historyPanel.getByRole("button", {name: "继续此分析", exact: true}).click();
  }
  await send("结束受控慢计算");
  await cell("P04", "复验已签认").waitFor();
  const completed = await get(first.id);
  assert.deepEqual(completed.state, latest.state);
  assert.equal(completed.version, recovered.version + 1);
  const retry = await rpc("chat.send", {text:"重新计算", structured_id:first.id});
  assert.equal(retry.structured, first.id, "显式重试是新一轮计算，不是重复递送");
  const resumed = await until(async () => {
    const snapshot = await get(first.id);
    return snapshot.version === completed.version + 1 && snapshot.status === "complete" && snapshot;
  });
  assert.deepEqual(resumed.state, latest.state);
  const duplicate = await rpc("chat.send", {text: "录入停工事件 E-04 来源 业主", structured_id: first.id});
  assert.equal(duplicate.unchanged, true);
  assert.equal((await get(first.id)).version, resumed.version);
  verified(10,109);
  assert.equal(variant.length, 3);
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(variant);
  await send("开展另一条铁路演练");
  await workspace.getByText(/298 公里 · 14 站 · 8 标段/).waitFor();
  await send("录入停工事件 E-04 来源 业主");
  await cell("Q04", "21 天").waitFor();
  await cell("Q05", "21 天").waitFor();
  await send("模拟分段移交");
  await cell("Q04", "8 天").waitFor();
  const alternative = (await rpc("timeline")).structuredAnalyses[0];
  assert.notEqual(alternative.id, first.id);
  assert.deepEqual((await get(first.id)), resumed);
  verified(116);
  console.log("RAIL_MS firstVisible=" + initialVisibleMs + " coreReconnect=" + restartVisibleMs);

  console.log("RAIL_DIRECT=" + [...marks].sort((a,b)=>a-b).join(","));
};
