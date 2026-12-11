/** The production React app, local fixtures, and real core over JSON-lines. */
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const { businessShot } = require("./business-evidence.cjs");

exports.supplyReview = async function supplyReview(page, { files, request }) {
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const rpc = async (method, params = {}) => {
    const response = await request({ version: 1, kind: "request", id: randomUUID(), method, params });
    assert.equal(response.error, undefined, JSON.stringify(response));
    return response.result;
  };
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const send = async text => {
    await editor.fill(text);
    await editor.press("Enter");
  };
  const table = page.getByRole("table", { name: "分析结果", exact: true });
  const panel = page.getByRole("complementary", { name: "分析依据", exact: true });
  const cells = row => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: row, exact: true }) });
  const status = async (a, b) => {
    await cells("A").getByRole("cell", { name: String(a), exact: true }).first().waitFor();
    await cells("B").getByRole("cell", { name: String(b), exact: true }).first().waitFor();
    assert.equal((await cells("A").getByRole("cell").allTextContents())[3], String(a));
    assert.equal((await cells("B").getByRole("cell").allTextContents())[3], String(b));
  };
  const digest = filename => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
  const original = files.map(digest);
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("开启全局执行授权");
  await page.getByRole("button", { name: "永久授权全部功能" }).click();
  await page.getByText("已永久授权全部功能。", { exact: true }).first().waitFor();
  await send("分析缺料，截止 2026-12-12。分析来源：" + files.map(file => `"${file}"`).join("、"));
  await table.waitFor();
  await status(50, 60);
  const [first] = (await rpc("timeline")).structuredAnalyses;
  const read = async (version) => (await rpc("structured.get", { id: first.id, version })).structuredAnalyses[0];
  assert.equal(first.version, 1);
  await cells("A").getByRole("button", { name: "核对", exact: true }).click();
  await panel.getByText("当前分析 · 第 1 版").waitFor();
  const signed = panel.locator("[data-slot=disclosure]").filter({ hasText: "approval.pdf" });
  await signed.locator(".disclosure-trigger").click();
  await signed.getByText("AP-001：书面签批 M-ALT → M-1（1:1）", { exact: true }).waitFor();
  assert.equal(await signed.count(), 1, "The unsigned PDF must not be used in the allocation");
  await signed.getByRole("button", { name: "打开对应原件" }).click();
  const pdf = page.getByRole("complementary", { name: "approval.pdf 资源面板" });
  await pdf.getByText("1 / 1", { exact: true }).waitFor();
  assert(await pdf.locator("canvas").isVisible(), "Exact evidence resource should render as an actual PDF");
  await pdf.getByRole("button", { name: "关闭", exact: true }).click();
  await cells("A").getByRole("button", { name: "核对", exact: true }).click();
  await panel.getByText("当前分析 · 第 1 版").waitFor();
  await send("不使用已批准替代，把在途 PO-17 推迟到 2026-12-20");
  await status(120, 60);
  await panel.getByText("当前分析 · 第 2 版").waitFor();
  const second = await read(2);
  assert.deepEqual(await read(1), first);
  assert.equal(second.id, first.id);
  assert.deepEqual(second.selection.inboundOverrides, { "PO-17": "2026-12-20" });
  const exportLink = page.getByRole("link", { name: /^下载(?:结果|分析与建议)$/ });
  await exportLink.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
  assert.equal(download.suggestedFilename(), second.export.name);
  const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.rows, second.rows);
  assert.deepEqual(files.map(digest), original, "A read-only analysis cannot modify source files");
  await businessShot(page, "S01", "supply-workspace-versioned-evidence");

  await page.getByRole("button", { name: "返回对话", exact: true }).first().click();
  await table.waitFor({ state: "hidden" });
  await send("查看历史记录");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  await history.getByRole("button").filter({ hasText: "分析缺料" }).first().click();
  await history.getByText(/缺料分析 · 第 1 版。/).waitFor();
  await history.getByText(/缺料分析 · 第 2 版。/).waitFor();
  await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  await table.waitFor();
  await status(120, 60);
  // No path entry: desktop-picked bytes go through the same import, and
  // must start a new analysis rather than overwriting the focused revision.
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(files);
  await send("使用刚选的来源分析缺料，截止 2026-12-12。");
  await status(50, 60);
  const all = (await rpc("timeline")).structuredAnalyses;
  assert.equal(all.length, 2);
  assert.notEqual(all[0].id, first.id);
  assert.equal(all[0].version, 1);
  assert.deepEqual(all[1], second);
  assert.equal(all[0].evidence.filter(x => x.label === "approval.pdf").length, 2);
  console.log("supply-review: verified real XLSX/CSV/PDF, scoped revision, immutable evidence/download/history, and path-free picker");
};
