/**
 * 桌面验收：四类视图实例（任务总览、表格、图表、文件卡）在同一条消息里呈现，
 * 数据来自核心的本地记录，文件卡不提供任何操作。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `scripts/serve-fake-provider.py --tool views` 准备。文件卡读取工作目录内的
 * 文件元数据，属于受全局授权约束的本地文件能力，脚本会先完成一次授权。
 *
 * 用法：node scripts/verify-views.cjs [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const out = process.argv[2] || process.env.TEMP;
const dist = path.join(__dirname, "..", "apps", "desktop", "dist");
const shots = [];
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function check(ok, message) {
  if (!ok) throw new Error(message);
  console.log(`PASS ${message}`);
}

function serve(route) {
  const url = new URL(route.request().url());
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/") || rel === "") rel += "index.html";
  const file = path.join(dist, rel);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return route.fulfill({ status: 404, body: "not found" });
  }
  route.fulfill({
    status: 200,
    contentType: types[path.extname(file)] || "application/octet-stream",
    body: fs.readFileSync(file),
  });
}

async function main() {
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    throw new Error("缺少构建产物，请先运行 npm run build");
  }
  const browser = await chromium.connectOverCDP("http://127.0.0.1:39333");
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30000);
  await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  await page.fill("textarea", "看看我关注的事项、统计、任务和文件");
  await page.waitForFunction(
    () => !document.querySelector('button[aria-label="发送"]').disabled,
    null,
    { timeout: 45000 },
  );
  await page.press("textarea", "Enter");

  // 文件卡需要本地文件能力；首次执行时先按全局授权关口完成授权。
  const grant = page.locator('section[aria-label="授权云仪使用全部功能"]');
  await grant.waitFor();
  await grant.getByRole("button", { name: "永久授权全部功能" }).click();

  const article = page
    .locator("article", { hasText: "看看我关注的事项、统计、任务和文件" })
    .first();
  const table = article.locator(".surface-table");
  const chart = article.locator(".surface-chart");
  const tasks = article.locator(".surface-tasks");
  const file = article.locator(".surface-file");
  await table.waitFor();
  await chart.waitFor();
  await tasks.waitFor();
  await file.waitFor();
  // 图表按需加载，等日期按钮出现后再断言。
  await chart.locator(".days button").first().waitFor({ timeout: 30000 });

  check((await table.innerText()).includes("demo/repo#42"), "表格显示本地事项");
  check(
    (await chart.locator(".days").innerText()).includes("12-"),
    "图表显示每日统计",
  );
  check(
    (await tasks.innerText()).includes("看看我关注的事项、统计、任务和文件"),
    "任务总览列出当前执行",
  );
  check((await file.innerText()).includes("说明.txt"), "文件卡显示文件名与路径");
  check((await file.locator("button").count()) === 0, "文件卡不提供打开或执行");
  await page.screenshot({ path: path.join(out, "yunyi-views.png") });
  shots.push(path.join(out, "yunyi-views.png"));

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
