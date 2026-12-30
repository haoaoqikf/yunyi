/**
 * 桌面验收：配置在对话内就地完成，设置页只剩模型配置与外观。
 *
 * 通过 WebView2 调试端口连接真实应用，用请求拦截把前端换成仓库内最新的
 * `apps/desktop/dist`，避免为了换界面而重新编译宿主；核心仍是打包后的进程。
 *
 * 前置：以调试端口 39333 启动的桌面应用，数据目录已由
 * tests/desktop/support/serve-fake-provider.py --tool config 配好假供应商。
 *
 * 用法：node tests/desktop/scenarios/verify-config.cjs [调试端口] [工作目录] [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const port = process.argv[2] || "39333";
const work = process.argv[3];
const out = process.argv[4] || process.env.TEMP;
const { dist, serve, check } = require("../support/desktop-assets.cjs");
const shots = [];

async function main() {
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    throw new Error("缺少构建产物，请先运行 npm run build");
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30000);

  await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  // 重载会打断进行中的 IPC 回调，必要时点一次重连再等核心就绪。
  for (let i = 0; i < 10; i++) {
    if (await page.locator(".sr-only").count()) break;
    const retry = page.getByRole("button", { name: "重新连接" });
    if (await retry.count()) await retry.first().click().catch(() => {});
    await page.waitForTimeout(1500);
  }
  await page.locator(".sr-only", { hasText: "本地核心已连接" }).waitFor();

  async function send(text) {
    await page.fill("textarea", text);
    await page.press("textarea", "Enter");
  }
  async function shot(name) {
    const file = path.join(out, `yunyi-config-${name}.png`);
    await page.screenshot({ path: file });
    shots.push(file);
  }

  await send(`把 ${work} 设为本地工作目录`);
  const folder = page
    .locator('.surface-config[data-state="待确认"]')
    .filter({ hasText: "本地工作目录" })
    .first();
  await folder.waitFor();
  await folder.locator('input[type="text"]').fill(work);
  await folder.getByRole("button", { name: "保存" }).click();
  const done = page
    .locator('.surface-config[data-state="已完成"]')
    .filter({ hasText: "本地工作目录" })
    .first();
  await done.waitFor();
  check(
    (await page.locator(".surface-notice").count()) === 0,
    "没有待确认项时提示消失",
  );
  await shot("workspace-after");

  // 设置页只剩模型配置与外观
  await page.getByRole("button", { name: "设置" }).click();
  await page.getByRole("button", { name: "返回对话" }).waitFor();
  for (const label of ["授权目录", "授权仓库", "只读凭据", "独立 ACP 适配器路径"]) {
    check(
      (await page.getByLabel(label).count()) === 0,
      `设置页不再提供「${label}」`,
    );
  }
  check(
    (await page.getByText("已配置供应商").count()) > 0,
    "设置页仍提供模型配置",
  );
  await shot("settings");

  console.log(JSON.stringify({ shots }, null, 2));
  // 通过 CDP 连接时保持句柄不会自行退出，验收结束直接结束进程。
  process.exit(0);
}

main().catch(async (error) => {
  console.error(error.message);
  process.exit(1);
});
