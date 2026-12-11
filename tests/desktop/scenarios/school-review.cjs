/** Production desktop route, isolated Python core and a replaceable fixture planner. */
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const { businessShot } = require("../support/business-evidence.cjs");

exports.schoolReview = async function schoolReview(page, { files, request, restart }) {
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const rpc = async (method, params = {}) => {
    const response = await request({ version: 1, kind: "request", id: randomUUID(), method, params });
    assert.equal(response.error, undefined, JSON.stringify(response));
    return response.result;
  };
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const state = snapshot => snapshot.state ?? snapshot;
  const table = page.getByRole("table", { name: "分析结果", exact: true });
  const panel = page.getByRole("complementary", { name: "分析依据", exact: true });
  const rows = key => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${key} · `) }) });
  const cell = (key, name) => rows(key).getByRole("cell", { name, exact: true });
  const changes = page.getByRole("complementary", { name: "待处理的变更", exact: true });
  const stage = id => changes.getByText(id + " 停用", { exact: true });
  const hash = filename => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
  const hashes = files.map(hash);
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(files);
  await editor.fill("三间教室临时停用，按原有教师和班级安排补课，通知先只出草稿。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await table.waitFor();
  await page.getByRole("region", { name: "补课协调", exact: true }).getByText(/11 场可安排，1 场待人工协调/).waitFor();
  await cell("C12", "待人工协调").waitFor();
  await cell("C11", "S11 · R-BACK").waitFor();
  await cell("C03", "Z03 · R-A").waitFor();
  await cell("C04", "Z04 · R-A").waitFor();
  await cell("C05", "S05 · R-B").waitFor();
  assert.equal(await table.getByRole("row").count(), 13);
  const [initial] = (await rpc("timeline")).structuredAnalyses;
  assert.equal(initial.version, 1);
  const id = initial.id;
  const current = async version => (await rpc("structured.get", { id, ...(version ? { version } : {}) })).structuredAnalyses[0];
  const act = (version, action, payload) => rpc("structured.action", { id, version, action, payload });

  for (const key of ["C01", "C02"]) {
    await rows(key).getByRole("button", { name: /^锁定(?:课程)?$/ }).click();
    await cell(key, "已锁定").waitFor();
  }
  assert.equal((await current()).version, 3);
  await rows("C11").getByRole("button", { name: "核对", exact: true }).click();
  await panel.getByText("当前分析 · 第 3 版").waitFor();
  await editor.fill("这是等待核对的未发送草稿");
  await act(3, "propose_closure", { roomId: "R-BACK", source: "值班提醒" });
  await stage("R-BACK").waitFor();
  assert.equal(await stage("R-BACK").count(), 1);
  assert.equal(await editor.inputValue(), "这是等待核对的未发送草稿");
  await panel.getByText("当前分析 · 第 4 版").waitFor();
  await act(4, "propose_closure", { roomId: "r-back", source: "物业通知" });
  assert.equal(await stage("R-BACK").count(), 1);
  assert.equal((await current()).version, 4);
  await cell("C11", "S11 · R-BACK").waitFor();
  await page.getByRole("button", { name: "采纳变更", exact: true }).click();
  await cell("C11", "S11 · R-C11").waitFor();
  await stage("R-BACK").waitFor({ state: "hidden" });
  await panel.getByText("当前分析 · 第 5 版").waitFor();
  await page.getByText("通知草稿（未发送）", { exact: true }).click();
  await page.getByText("课程 11（C11）补课：S11，教室 R-C11。", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: /发送通知/ }).count(), 0);
  const adopted = await current();
  assert.deepEqual(state(adopted).assignments.C01, state(initial).assignments.C01);
  assert.deepEqual(state(adopted).assignments.C02, state(initial).assignments.C02);
  assert.deepEqual(Object.keys(state(adopted).assignments).filter(key =>
    JSON.stringify(state(initial).assignments[key]) !== JSON.stringify(state(adopted).assignments[key])), ["C11"]);
  assert.deepEqual((await current(1)).rows, initial.rows);

  await businessShot(page, "S03", "school-scoped-replan");
  const link = page.getByRole("link", { name: /^下载(?:结果|分析与建议)$/ });
  await link.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.equal(exported.version, adopted.version);
  assert.deepEqual(exported.rows, adopted.rows);
  assert.deepEqual(state(exported).noticeDraft, state(adopted).noticeDraft);

  await restart({ crash: true });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const restoreAnalysis = page.getByRole("button", { name: "打开结构化分析", exact: true }).last();
  // The local core may reconnect before its analysis snapshot has arrived.
  await table.or(restoreAnalysis).first().waitFor();
  if (!(await table.isVisible())) await restoreAnalysis.click();
  await cell("C01", "已锁定").waitFor();
  await cell("C02", "已锁定").waitFor();
  await cell("C11", "S11 · R-C11").waitFor();
  assert.equal((await current()).version, 5);
  await act(5, "propose_closure", { roomId: "R-BACK", source: "重启后的同一事件" });
  assert.equal((await current()).version, 5);
  assert.deepEqual(files.map(hash), hashes, "Input schedule must not be modified.");
  console.log("PASS 稳定课表、双锁、事件合并、采纳只更新一门课，证据与草稿同版本，真实核心重启不重放");
};
