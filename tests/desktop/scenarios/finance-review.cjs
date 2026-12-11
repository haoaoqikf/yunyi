/** Finance acceptance through real browser upload, core transport and download. */
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");

exports.financeReview = async function financeReview(page, { files, request, restart }) {
  page.setDefaultTimeout(18000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const rpc = async (method, params = {}) => {
    const response = await request({ version: 1, kind: "request", id: randomUUID(), method, params });
    assert.equal(response.error, undefined, JSON.stringify(response));
    return response.result;
  };
  const send = async text => {
    const editor = page.getByRole("textbox", { name: "消息", exact: true });
    await editor.fill(text);
    await editor.press("Enter");
  };
  const table = page.getByRole("table", { name: "分析结果", exact: true });
  const panel = page.getByRole("complementary", { name: "分析依据", exact: true });
  const row = name => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
  const at = async (name, difference) => {
    await row(name).getByRole("cell", { name: difference, exact: true }).first().waitFor();
    assert.equal((await row(name).getByRole("cell").allTextContents())[3], difference);
  };
  const digest = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const original = files.map(digest);
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await page.locator('input[type=file][accept*="xlsx"]').setInputFiles(files);
  await send("财务对账，核对 2026-11 的发票与流水");
  await at("SUP-A / INV-A2", "¥1,000.00");
  await at("SUP-B / INV-A1", "¥200.00");
  const [v1] = (await rpc("timeline")).structuredAnalyses;
  assert.equal(v1.domain, "finance");
  assert.equal(v1.version, 1);
  assert.equal(v1.audit.filter(x => x.excerpt.includes("重复记录")).length, 1);
  assert.equal(v1.rows.find(x => x.values.reference === "SUP-A / INV-A1").values.settled, "¥6,000.00");
  assert.equal(v1.rows.find(x => x.values.reference === "SUP-A / INV-A2").values.settled, "¥3,000.00");
  await row("BANK-B / REF-1").getByRole("button", { name: "核对", exact: true }).click();
  await panel.getByText("当前分析 · 第 1 版").waitFor();

  const refund = panel.locator("[data-slot=disclosure]").filter({ hasText: "refund.pdf" });
  await refund.locator(".disclosure-trigger").click();
  await refund.getByRole("button", { name: "打开对应原件" }).click();
  const pdf = page.getByRole("complementary", { name: "refund.pdf 资源面板" });
  await pdf.getByText("1 / 1", { exact: true }).waitFor();
  await pdf.locator("canvas").waitFor({ state: "visible" });
  await pdf.getByRole("button", { name: "关闭", exact: true }).click();
  await row("BANK-B / REF-1").getByRole("button", { name: "核对", exact: true }).click();

  // The same workspace must update the open evidence pane to the new version.
  await send("退款按实际到账月份重算，手续费单独列出来");
  await at("SUP-A / INV-A2", "¥1,000.00");
  await at("SUP-B / INV-A1", "¥0.00");
  await panel.getByText("当前分析 · 第 2 版").waitFor();
  await row("BANK-A / FEE-1").getByRole("cell", { name: "¥12.30", exact: true }).waitFor();
  await row("BANK-B / REF-1").getByRole("cell", { name: /本期不计入/ }).waitFor();
  const read = async version => (await rpc("structured.get", { id: v1.id, version })).structuredAnalyses[0];
  const v2 = await read(2);
  assert.equal(v2.selection.refundBasis, "received");
  assert.equal(v2.selection.splitFees, true);
  assert.deepEqual(await read(1), v1);
  assert.match(v2.summary, /净支付 ¥11,000\.00，未付 ¥1,000\.00/);

  const exportLink = page.getByRole("link", { name: /^下载(?:结果|分析与建议|复核清单)$/ });
  await exportLink.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
  assert.equal(download.suggestedFilename(), v2.export.name);
  const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.rows, v2.rows);
  assert.deepEqual(files.map(digest), original, "files stayed read-only");

  await restart();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const back = page.getByRole("button", { name: "返回对话", exact: true }).first();
  if (await back.isVisible()) await back.click();
  await send("查看历史记录");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  await history.getByRole("button").filter({ hasText: "财务对账" }).first().click();
  await history.getByText(/财务对账 · 第 1 版。/).waitFor();
  await history.getByText(/财务对账 · 第 2 版。/).waitFor();
  await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  await at("SUP-B / INV-A1", "¥0.00");
  assert.deepEqual(await read(1), v1);
  console.log("finance-review: real XLSX/CSV/PDF, duplicate and supplier isolation, versioned evidence/export, restart/history");
};
