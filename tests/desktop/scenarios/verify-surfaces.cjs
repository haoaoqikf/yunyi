/**
 * 桌面验收：授权卡与执行进度挂载在触发它的消息下；授权后显示结果与执行步骤；
 * 重开后记录仍可回看但不再可操作。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `tests/desktop/support/serve-fake-provider.py --tool write --rounds 1` 准备。
 *
 * 用法：node tests/desktop/scenarios/verify-surfaces.cjs <工作目录> [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const work = process.argv[2];
const out = process.argv[3] || process.env.TEMP;
const dist = path.join(__dirname, "../../..", "apps", "desktop", "dist");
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
  if (!work) throw new Error("用法：node tests/desktop/scenarios/verify-surfaces.cjs <工作目录> [输出目录]");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    throw new Error("缺少构建产物，请先运行 npm run build");
  }
  const target = path.join(work, "1-验收.md");
  fs.rmSync(target, { force: true });

  const port = process.env.YUNYI_E2E_PORT || "39333";
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30000);
  await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");

  async function shot(name) {
    const file = path.join(out, `yunyi-${name}.png`);
    await page.screenshot({ path: file });
    shots.push(file);
  }

  await page.fill("textarea", "把结论写到 验收.md");
  await page.waitForFunction(
    () => !document.querySelector('button[aria-label="发送"]').disabled,
    null,
    { timeout: 45000 },
  );
  await page.press("textarea", "Enter");

  const article = page.locator("article", { hasText: "把结论写到 验收.md" }).first();
  const trust = article.locator('section[aria-label="授权云仪使用全部功能"]');
  await trust.waitFor();
  check(
    (await article.locator('section[aria-label="授权云仪使用全部功能"]').count()) === 1,
    "授权卡出现在触发它的那条消息下，而不是对话末尾",
  );
  const scope = await trust.innerText();
  check(scope.includes("本地文件") && scope.includes("PowerShell"), "授权卡列出完整范围");

  const run = article.locator(".surface-run");
  await run.waitFor();
  check((await run.innerText()).includes("等待你的确认"), "进度卡显示等待授权");
  await shot("trust-before");

  await trust.getByRole("button", { name: "永久授权全部功能" }).click();
  const result = article.locator('xpath=following-sibling::article[1][@data-author="assistant"]');
  const completed = result.getByRole("button", { name: "执行过程", exact: true });
  await completed.waitFor({ timeout: 45000 });
  check(fs.readFileSync(target, "utf8") === "界面验收写入。", "授权后写入生效");
  await completed.click();
  await result.locator(".run-steps").getByText("写入文件", { exact: true }).waitFor();
  check(true, "展开后可查看已执行的写入步骤");
  check(
    (await trust.innerText()).includes("已永久授权全部功能"),
    "授权结果留在同一张卡上",
  );
  check((await trust.getByRole("button").count()) === 0, "决定后不再可操作");
  await shot("trust-after");

  // 重开后记录仍可回看，但已决定的实例没有动作。
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  await page.waitForSelector('section[aria-label="授权云仪使用全部功能"]');
  check((await page.locator(".surface-run").count()) >= 1, "重开后仍可回看执行进度");
  check(
    (await page.locator('section[aria-label="授权云仪使用全部功能"] button').count()) === 0,
    "重开后已决定的记录不可操作",
  );
  await shot("reopened");

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  // CDP 连接仍可能持有句柄，交由外层运行器清理测试宿主。
  process.exit(1);
});
