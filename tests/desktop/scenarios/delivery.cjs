const { businessShot } = require("../support/business-evidence.cjs");
/** 共享业务场景，Windows WebView2 与 Chromium 桥接层使用同一组断言。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFile(file) {
  for (let i = 0; i < 200; i++) {
    if (fs.existsSync(file)) return;
    await delay(50);
  }
  throw new Error("未收到目录定位结果");
}
function forbidden(page) {
  return page.getByText(/本地工作目录|永久授权全部功能/);
}
async function requireNoPermission(page) {
  assert.equal(await forbidden(page).count(), 0, "常规操作不应弹工作目录或再次授权");
}
async function showWeb(page, expectedAfterInput) {
  const card = page.locator(".web-artifact-card").filter({has:page.getByRole("button",{name:"打开预览：delivery",exact:true})});
  const notes = card.locator(".visual-notes > .disclosure-trigger");
  await notes.waitFor();
  assert.equal(await notes.getAttribute("aria-expanded"),"false");
  await notes.click();
  await card.getByText("网页已生成，可以预览。",{exact:true}).waitFor();
  await notes.click();
  await card.getByRole("button",{name:"打开预览：delivery",exact:true}).click();
  const pane = page.getByRole("complementary", { name: "delivery.html 资源面板" });
  const frame = pane.frameLocator("iframe");
  await frame.getByRole("heading", { name: "交付验收网页" }).waitFor();
  if (expectedAfterInput) {
    await frame.locator("#n").fill("5");
    await frame.locator("#result").filter({ hasText: /^25$/ }).waitFor();
  }
  await requireNoPermission(page);
  await pane.getByRole("button", { name: "收起" }).click();
  await pane.waitFor({ state: "detached" });
}
async function send(page, text) {
  const input = page.locator(".composer textarea");
  await input.fill(text);
  await input.press("Enter");
}
async function showVisual(page) {
  const reply = page.locator("article[data-author=assistant]", { hasText: "可以拖动滑杆查看电压变化。" })
    .filter({ has: page.getByRole("region", { name: "交互演示", exact: true }) });
  const inline = reply.getByRole("region", { name: "交互演示", exact: true });
  const iframe = inline.locator("iframe");
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await reply.locator(".visual-notes").count(), 0);
  const frame = inline.frameLocator("iframe");
  const voltage = frame.locator("#voltage");
  await voltage.waitFor();
  const slider = frame.getByRole("slider", {name: "电压"});
  const handle = await slider.elementHandle();
  // 夹具控件超出默认 iframe 高度；必须在键盘聚焦引发滚动前完整可见。
  await (await handle.ownerFrame()).waitForFunction(
    (el) => el.getBoundingClientRect().bottom <= window.innerHeight && window.scrollY === 0, handle,
  );
  assert((await iframe.boundingBox()).height <= 620);
  const before = await voltage.getAttribute("width");
  await slider.press("ArrowRight");
  assert.notEqual(await voltage.getAttribute("width"), before);
}

async function delivery(page, ctx, { restarted = false } = {}) {
  page.setDefaultTimeout(25000);
  // 累计监听，避免只检查最终 DOM 而漏掉中途出现即消失的授权卡。
  await page.evaluate(() => {
    window.__deliveryPromptSeen = false;
    const watch = () => {
      if (document.body.innerText.match(/本地工作目录|永久授权全部功能/)) window.__deliveryPromptSeen = true;
    };
    new MutationObserver(watch).observe(document.body, { subtree: true, childList: true, characterData: true });
    watch();
  });
  const root = path.join(ctx.data, "downloads");
  if (!restarted) {
    await send(page, "做个网页给我看");
    await showWeb(page, true);
    for (const [sequence, filename] of [["第一次", "delivery.pdf"], ["第二次", "delivery (1).pdf"]]) {
      await send(page, sequence + "下载这份 PDF");
      await page.getByText(sequence + "下载完成。", { exact: true }).waitFor();
      await requireNoPermission(page);
      const card = page.getByRole("region", { name: "文件", exact: true }).filter({ has: page.getByRole("heading", { name: filename, exact: true }) });
      await card.getByText(path.join(root, filename), { exact: true }).waitFor();
    }
    const folder = page.getByRole("region", { name: "文件", exact: true }).filter({ has: page.getByRole("heading", { name: "delivery (1).pdf", exact: true }) });
    await folder.getByRole("button", { name: "打开所在目录" }).click();
    const receipt = path.join(ctx.data, "revealed.json");
    await waitFile(receipt);
    assert.equal(fs.realpathSync(JSON.parse(fs.readFileSync(receipt, "utf8"))), fs.realpathSync(root));
    assert.equal(await folder.evaluate(card => {
      const heading = card.querySelector("h4");
      const path = card.querySelector("p:not(.surface-detail)");
      const range = document.createRange();
      range.selectNodeContents(path);
      return Math.abs(range.getBoundingClientRect().left - heading.getBoundingClientRect().left) <= 1;
    }), true, "路径与文件名共用阅读起点");
    await businessShot(page, "R08", "downloaded-files");
    const second = page.locator("article", { hasText: "第二次下载完成。" });
    await second.getByRole("button", { name: /delivery.pdf/ }).click();
    const pdf = page.getByRole("complementary", { name: "delivery.pdf 资源面板" });
    await pdf.getByText("1 / 1", { exact: true }).waitFor();
    await pdf.getByRole("button", { name: "收起" }).click();
    await pdf.waitFor({ state: "detached" });
    assert.deepEqual(fs.readdirSync(root).sort(), ["delivery (1).pdf", "delivery.pdf"]);
    assert.match(fs.readFileSync(path.join(root, "delivery.pdf"), "utf8"), /Fixture 1/);
    assert.match(fs.readFileSync(path.join(root, "delivery (1).pdf"), "utf8"), /Fixture 2/);
    await send(page, "用一张可操作的图讲解电压变化");
    await showVisual(page);
  } else {
    // Startup restores the current result, not an append-only history list.
    // Reopen earlier deliveries through the public history command.
    await send(page, "查看连续对话");
    await page.getByRole("region", {name:"连续对话", exact:true}).waitFor();
    await showWeb(page, false);
    await showVisual(page);
    await page.getByRole("region", { name: "文件", exact: true }).getByRole("heading", { name: "delivery (1).pdf", exact: true }).waitFor();
  }
  assert.equal(await page.evaluate(() => window.__deliveryPromptSeen), false);
  console.log(restarted ? "PASS 重启后可打开原网页、操作内嵌演示并找到下载记录" : "PASS 实际核心保存的网页可预览和内嵌操作，下载不覆盖且不重复授权");
}
module.exports = { delivery };
