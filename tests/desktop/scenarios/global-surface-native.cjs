/** Native WebView2 smoke for the focus-sensitive part of the workspace policy. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

async function main() {
  const [data, evidence] = process.argv.slice(2);
  assert(path.basename(path.dirname(data)).startsWith("yunyi-delivery-"));
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.YUNYI_E2E_PORT || 39333}`);
  try {
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(20000);
    await page.setViewportSize({ width: 1100, height: 760 });
    const editor = page.getByRole("textbox", { name: "消息", exact: true });
    const modal = page.getByRole("dialog", { name: "需要你确认", exact: true });
    const rail = page.getByRole("complementary", { name: "发现", exact: true });
    const pdf = page.getByRole("complementary", { name: "three-pages.pdf 资源面板", exact: true });
    const show = (host, title) => host.getByRole("button", { name: title, exact: true });
    const send = async text => {
      await editor.fill(text);
      await page.locator('button[aria-label="发送"]:enabled').waitFor();
      await editor.press("Enter");
    };
    const reply = text => page.getByText(text, { exact: true }).waitFor();
    await reply("本地核心已连接");
    await send("比较 CSS 流程的两种方案，给一个能调整年限的内置面板");
    await reply("两种方案已经对照，可改变年限。");
    await send("移入回收站前必须问我");
    await reply("移入回收站前会请你确认。");
    const target = path.join(data, "work", "cancel.txt");
    await send(`请删掉旧稿，把它移入回收站："${target}"`);
    const card = page.getByRole("button", { name: /three-pages\.pdf/ });
    await card.click();
    for (let i = 1; i < 3; i++) {
      await pdf.getByText(`${i} / 3`, { exact: true }).waitFor();
      await show(pdf, "下一页").click();
    }
    await pdf.getByText("3 / 3", { exact: true }).waitFor();
    const canvas = await pdf.locator("canvas").elementHandle();
    assert(canvas);
    const draft = "确认期间保留这段草稿";
    await editor.fill(draft);
    const zoom = show(pdf, "放大");
    await zoom.focus();
    fs.writeFileSync(path.join(data, "feed-ready"), "");
    fs.writeFileSync(path.join(data, "decision-ready"), "");
    await modal.waitFor();
    assert.equal(await rail.count(), 0);
    assert(await show(modal, "关闭").evaluate(el => el === document.activeElement));
    await page.screenshot({ path: path.join(evidence, "global-surface-native-dialog.png") });
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    await page.waitForFunction(el => el === document.activeElement, await zoom.elementHandle());
    assert(await canvas.evaluate(el => el.isConnected));
    assert.equal(await editor.inputValue(), draft);
    assert(fs.existsSync(target));
    await page.setViewportSize({ width: 690, height: 740 });
    await page.waitForFunction(() => document.querySelector(".layout").dataset.previewLayout === "focus");
    await pdf.getByText("3 / 3", { exact: true }).waitFor();
    await show(pdf, "关闭").focus();
    await page.keyboard.press("Escape");
    await page.locator("aside.resource-panel").waitFor({ state: "detached" });
    assert.equal(await editor.inputValue(), draft);
    await page.waitForFunction(el => el === document.activeElement, await card.elementHandle());
    assert(fs.existsSync(target));
    console.log("PASS WebView2 真实弹窗、保留 PDF 第三页与草稿、窄窗和键盘焦点返回");
  } finally {
    await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
