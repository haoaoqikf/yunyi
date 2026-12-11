/** Actual app + Python transport + versioned file evidence, with isolated data. */
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const { businessShot } = require("./business-evidence.cjs");

exports.inspectionReview = async function inspectionReview(page, { fixture, request, restart, faultInjected = false }) {
  page.setDefaultTimeout(20000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const rpc = async (method, params = {}) => {
    const response = await request({ version: 1, kind: "request", id: randomUUID(), method, params });
    assert.equal(response.error, undefined, JSON.stringify(response));
    return response.result;
  };
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const picker = page.locator('input[type=file][accept*="xlsx"]');
  const send = async (text, files) => {
    if (files) await picker.setInputFiles(files);
    await editor.fill(text);
    await editor.press("Enter");
  };
  const allFiles = [...fixture.initial, ...fixture.repair];
  const digests = () => allFiles.map(file => createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
  const original = digests();
  const plan = page.getByRole("region", { name: "验收户型示意图", exact: true });
  const evidence = page.getByRole("complementary", { name: "分析依据", exact: true });
  const result = page.getByRole("table", { name: "分析结果", exact: true });
  const current = async () => (await rpc("timeline")).structuredAnalyses[0];
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("对照竣工验收图纸和现场照片，把问题标在户型图上。", fixture.initial);
  await plan.waitFor();
  if (faultInjected) {
    await plan.getByText(/照片和验收清单仍保留/).waitFor();
    const partial = await current();
    assert.equal(partial.status, "partial");
    const partialRows = partial.rows;
    assert.equal(partialRows.length, 8);
    await plan.getByRole("button", { name: /重试(?:图纸|读取原件)/ }).click();
    await plan.getByText(/照片和验收清单仍保留/).waitFor({ state: "hidden" });
    const after = await current();
    assert.equal(after.status, "complete");
    assert.deepEqual(after.rows, partialRows, "Retry must only restore the failed drawing");
  }
  await plan.getByText(/R2 ·/).waitFor();
  const first = await current();
  assert.equal(first.spatial.planSha, fixture.approvedSha);
  assert.equal(first.rows.length, 8);
  assert.equal(first.rows[0].regionKey, "main-bath");
  assert.equal(first.rows[0].evidence.filter(x => x.resource.kind === "image").length, 1);

  await plan.getByRole("button", { name: "打开原件", exact: true }).click();
  const pdf = page.getByRole("complementary", { name: "plan.pdf 资源面板", exact: true });
  await pdf.getByText("1 / 1", { exact: true }).waitFor();
  assert(await pdf.locator("canvas").isVisible(), "Original PDF renders on the real preview");
  await pdf.getByRole("button", { name: "关闭", exact: true }).click();

  await plan.getByRole("button", { name: /^主卫，2/ }).click();
  // Room selection is an independently persisted interaction; await its
  // committed version before acting on the drawing again.
  for (let attempt = 0; attempt < 60; attempt++) {
    const state = await current();
    if (state.spatial?.selectedRegion === "main-bath" && state.status === "complete") break;
    if (attempt === 59) assert.fail("Region selection did not persist");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await plan.getByRole("button", { name: /门口收边/ }).click();
  await evidence.getByText(/初查照片 · P1/).waitFor();
  await plan.getByRole("button", { name: /门口收边/ }).and(plan.locator("[aria-current=true]")).waitFor();
  const lockedPhoto = evidence.locator("[data-slot=disclosure]").filter({ hasText: "initial-01.png" });
  await lockedPhoto.locator(".disclosure-trigger").click();
  await lockedPhoto.getByRole("button", { name: "打开对应原件" }).click();
  const png = page.getByRole("complementary", { name: "initial-01.png 资源面板", exact: true });
  await png.locator("img").first().waitFor();
  assert(await png.locator("img").first().evaluate(element => element.complete && element.naturalWidth > 0));
  await png.getByRole("button", { name: "关闭", exact: true }).click();

  await send("把照片 P1 从主卫改到次卫");
  const issue = result.getByRole("row").filter({ hasText: "门口收边" });
  await issue.getByRole("rowheader", { name: "次卫", exact: true }).waitFor();
  await send("新增复验照片", fixture.repair);
  await page.getByText(/^5 项待整改、2 项待复验、1 项证据不足/).waitFor();
  const done = await current();
  assert.equal(done.id, first.id);
  assert.equal(done.rows[0].regionKey, "second-bath");
  assert.equal(done.rows[0].values.state, "待复验");
  assert.equal(done.spatial.selectedKey, "Q1");
  assert.equal(done.rows.filter(r => r.values.state === "证据不足").length, 1);
  const still = await rpc("structured.get", { id: done.id, version: first.version });
  assert.deepEqual(still.structuredAnalyses[0], first);
  await issue.getByRole("button", { name: "核对", exact: true }).click();
  await evidence.getByText(/整改照片 · R1/).waitFor();
  const exportLink = page.getByRole("link", { name: /^下载(?:结果|分析与建议)$/ });
  await exportLink.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), exportLink.click()]);
  const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.deepEqual(exported.rows, done.rows, "Same rows in download and current workspace");
  assert.deepEqual(digests(), original, "Never modifies source drawings or photos");

  if (restart) await restart();
  else await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  if (!await plan.isVisible()) {
    await send("查看历史记录");
    const history = page.getByRole("region", { name: "历史记录", exact: true });
    await history.getByRole("button").filter({ hasText: /竣工验收图纸/ }).first().click();
    await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  }
  await plan.getByText(/R2 ·/).waitFor();
  await plan.getByRole("button", { name: /门口收边/ }).and(plan.locator("[aria-current=true]")).waitFor();
  assert.deepEqual(await current(), done, "Persisted drawing, selection, correction and evidence");
  await businessShot(page, "R09", "inspection-spatial-evidence");
  console.log("inspection-review: same-name PDF, picture/PDF previews, correction, 5/2/1, versioned export and resume" +
    (faultInjected ? ", isolated PDF retry" : ""));
};
