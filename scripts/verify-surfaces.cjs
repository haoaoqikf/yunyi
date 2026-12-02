/**
 * 桌面验收：在已打包的桌面应用里加载当前技能的界面资源，检查授权卡就地出现、
 * 允许与拒绝写回终态、重开后仍可回看但按钮失效。
 *
 * 通过 WebView2 调试端口连接真实应用，用请求拦截把前端换成仓库内最新的
 * `apps/desktop/dist`，避免为了换界面而重新编译宿主；核心仍是打包后的进程。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录已由
 * scripts/serve-fake-provider.py 配好假供应商与工作目录。
 *
 * 用法：node scripts/verify-surfaces.cjs [输出目录]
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
  const context = browser.contexts()[0];
  const page = context.pages()[0];
  page.setDefaultTimeout(30000);

  await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea", { timeout: 30000 });

  async function send(text) {
    // 重载后核心可能仍在连接，发送按钮在就绪前是禁用的；等它可以点了再提交。
    await page.fill("textarea", text);
    await page.waitForFunction(
      () => !document.querySelector('button[aria-label="发送"]').disabled,
      null,
      { timeout: 45000 },
    );
    await page.press("textarea", "Enter");
  }
  async function shot(name) {
    const file = path.join(out, `yunyi-${name}.png`);
    await page.screenshot({ path: file });
    shots.push(file);
  }

  // 一、允许一次
  await send("把结论写到 验收.md");
  const pending = page.locator('.surface-approval[data-state="待确认"]').first();
  await pending.waitFor();

  const article = page.locator("article", { hasText: "把结论写到 验收.md" }).first();
  check(
    (await article.locator(".surface-approval").count()) === 1,
    "授权卡出现在触发它的那条消息下，而不是对话末尾",
  );
  check(
    (await pending.locator("text=write_file").count()) === 1,
    "卡片显示要执行的工具",
  );
  check(
    (await pending.locator("text=1-验收.md").count()) === 1,
    "卡片显示操作目标",
  );
  check(
    (await page.locator(".surface-notice").innerText()).includes("1 项"),
    "输入框上方提示有待确认项",
  );
  await shot("approved-before");

  await pending.getByRole("button", { name: "允许一次" }).click();
  const allowed = page.locator('.surface-approval[data-state="允许"]').first();
  await allowed.waitFor();
  check((await allowed.innerText()).includes("执行完成"), "允许后写回执行结果");
  check((await allowed.getByRole("button").count()) === 0, "决定后不再可操作");
  check(
    (await page.locator(".surface-notice").count()) === 0,
    "没有待确认项时提示消失",
  );
  await shot("approved-after");

  // 二、拒绝
  await send("再写一个文件");
  const second = page.locator('.surface-approval[data-state="待确认"]').first();
  await second.waitFor();
  await second.getByRole("button", { name: "拒绝" }).click();
  const denied = page.locator('.surface-approval[data-state="拒绝"]').first();
  await denied.waitFor();
  check(
    (await denied.innerText()).includes("已拒绝本次操作"),
    "拒绝后保留拒绝结果",
  );
  await shot("denied");

  // 三、执行进度随执行推进在同一实例上更新，页面不重载
  await send("再写一个文件，看看进度");
  const progress = page
    .locator("article", { hasText: "再写一个文件，看看进度" })
    .first();
  const run = progress.locator(".surface-run");
  await run.waitFor();
  await run.getByText("等待你的确认").waitFor({ timeout: 30000 });
  check((await run.innerText()).includes("0 / 12"), "进度卡显示已完成调用数");
  const handle = await run.elementHandle();
  await progress
    .locator('.surface-approval[data-state="待确认"]')
    .getByRole("button", { name: "允许一次" })
    .click();
  await page.waitForFunction(
    (card) => card.dataset.state === "完成",
    await run.elementHandle(),
    { timeout: 30000 },
  );  check(
    await handle.evaluate((element) => element.isConnected),
    "进度卡在原位更新，页面没有重载",
  );
  check((await run.innerText()).includes("1 / 12"), "完成后写回调用数");
  await shot("live-run");

  // 四、重开后仍可回看，但按钮失效
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea", { timeout: 30000 });
  await page.waitForSelector(".surface-approval", { timeout: 30000 });
  check(
    (await page.locator(".surface-approval").count()) === 3,
    "重开后三条授权记录都还在",
  );
  check(
    (await page.locator(".surface-approval button").count()) === 0,
    "重开后已决定的记录不可操作",
  );
  await shot("reopened");

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
