const { chromium } = require("playwright-core");
const { flowDesign } = require("./flow-design.cjs");
const path = require("node:path");

async function main() {
  const [evidence] = process.argv.slice(2);
  const port = process.env.YUNYI_E2E_PORT;
  if (!port || !evidence) throw Error("请从 Windows 桌面验收入口运行");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.locator(".composer textarea").waitFor({timeout: 60000});
    await flowDesign(page, {evidence, native: true});
  } catch (error) {
    await page.screenshot({path: path.join(evidence, "flow-native-failure.png")}).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
