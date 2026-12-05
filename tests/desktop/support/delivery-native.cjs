const { chromium } = require("playwright-core");
const { delivery } = require("../scenarios/delivery.cjs");
const { clipboard } = require("../scenarios/clipboard.cjs");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const [data, out, phase] = process.argv.slice(2);
  const port = process.env.YUNYI_E2E_PORT;
  if (!port || !data || !out) throw new Error("请从统一 Windows 桌面验收入口运行");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.locator(".composer textarea").waitFor({timeout: 60000});
    await delivery(page, {data}, { restarted: phase === "restart" });
    if (phase !== "restart") await clipboard(page, { alreadyDelivered: true });
  } catch (error) {
    await page.screenshot({path: path.join(out, "delivery-" + (phase || "initial") + "-failure.png")}).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {console.error(e); process.exitCode = 1;});
