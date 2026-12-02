/**
 * 桌面验收（真实供应商）：在真实窗口里发送一条真实提问，核对流式回答、组件渲染
 * 与重开后的持久化。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `scripts/seed-real-provider.py` 复制了日常供应商配置。
 *
 * 用法：node scripts/verify-real-ui.cjs [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const out = process.argv[2] || process.env.TEMP;
const dist = path.join(__dirname, "..", "apps", "desktop", "dist");
const question =
  "请用比较表列出三种早餐搭配的热量、准备时间和价格，再用两句话给结论。";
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
  page.setDefaultTimeout(60000);

  async function timeline() {
    return page.evaluate(async () => {
      const request = {
        version: 1,
        kind: "request",
        id: crypto.randomUUID(),
        method: "timeline",
        params: {},
      };
      const response = await window.__TAURI_INTERNALS__.invoke("core_request", {
        request,
      });
      if (response.error) throw new Error(response.error);
      return response.result;
    });
  }

  await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  // 重载可能打断首次连接；必要时点一次重新连接，再等核心就绪。
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await page.locator(".sr-only", { hasText: "本地核心已连接" }).count()) break;
    const retry = page.getByRole("button", { name: "重新连接" });
    if (await retry.count()) await retry.first().click().catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (!(await page.locator(".sr-only", { hasText: "本地核心已连接" }).count())) {
    await page.screenshot({ path: path.join(out, "yunyi-real-failed.png") });
    throw new Error("核心没有连上：" + (await page.locator("body").innerText()).slice(0, 300));
  }
  await page.fill("textarea", question);
  await page.waitForFunction(
    () => !document.querySelector('button[aria-label="发送"]').disabled,
    null,
    { timeout: 120000 },
  );
  await page.press("textarea", "Enter");

  const user = page
    .locator('article[data-author="user"]')
    .filter({ hasText: question })
    .last();
  await user.waitFor({ timeout: 30000 });
  const questionId = Number((await user.getAttribute("id")).slice(4));

  const reply = page.locator('article[data-author="assistant"]').last();
  await reply.waitFor({ timeout: 240000 });
  const table = reply.locator(".reply-card table");
  await table.waitFor({ timeout: 240000 });
  check((await table.locator("thead th").count()) >= 2, "真实回答渲染为可排序表格");
  check((await table.locator("tbody tr").count()) >= 2, "表格至少两行数据");

  const text = await reply.innerText();
  check(text.trim().length > 20, "回答正文不只包含组件");
  await page.screenshot({ path: path.join(out, "yunyi-real-reply.png") });
  shots.push(path.join(out, "yunyi-real-reply.png"));

  // 与核心落库的结果对齐：回答已完成，组件已保存，没有残留的半截片段。
  const data = await timeline();
  const stored = data.messages.find(
    (message) => message.role === "云仪" && message.reply_to === questionId,
  );
  check(Boolean(stored), "核心时间线里有对应回答");
  check(stored.status === "完成", "回答状态为完成");
  check(!stored.detail.partial, "没有残留的流式片段");
  const components = stored.detail.components || [];
  check(components.length > 0, "回答带已保存的组件");
  check(
    components.some((component) => component.type === "comparison"),
    "保存的组件包含比较表",
  );

  // 重开后同一回答与组件仍在。
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  const reopened = page
    .locator('article[data-author="assistant"]')
    .filter({ hasText: stored.body.slice(0, 12) })
    .first();
  await reopened.waitFor({ timeout: 60000 });
  await reopened.locator(".reply-card table").waitFor({ timeout: 60000 });
  check(true, "重开后回答与表格仍在");

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
