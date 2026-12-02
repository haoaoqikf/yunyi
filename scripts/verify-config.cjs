/**
 * 桌面验收：配置在对话内就地完成，设置页只剩模型配置与外观。
 *
 * 通过 WebView2 调试端口连接真实应用，用请求拦截把前端换成仓库内最新的
 * `apps/desktop/dist`，避免为了换界面而重新编译宿主；核心仍是打包后的进程。
 *
 * 前置：以调试端口 39333 启动的桌面应用，数据目录已由
 * scripts/serve-config-provider.py 配好假供应商。
 *
 * 用法：node scripts/verify-config.cjs [调试端口] [工作目录] [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const port = process.argv[2] || "39333";
const work = process.argv[3];
const out = process.argv[4] || process.env.TEMP;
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

  // 一、凭据在弹窗里填写，值不落到对话正文
  const token = "ghp_verify_sentinel_7f3";
  await send("帮我配置 GitHub 只读凭据");
  const dialog = page.locator("dialog.surface-modal");
  await dialog.waitFor();
  const secret = dialog.locator('.surface-config[data-state="待确认"]').first();
  await secret.waitFor();
  check((await secret.innerText()).includes("GitHub 只读凭据"), "卡片说明要配置的项");
  const input = secret.locator('input[type="password"]');
  check((await input.count()) === 1, "凭据使用安全输入框");
  check(
    (await page.locator('article[data-author="user"] .surface-placeholder').count()) === 1,
    "凭据弹窗在原消息位置保留待填占位",
  );
  await shot("secret-before");

  await input.fill(token);
  await secret.getByRole("button", { name: "保存" }).click();
  await dialog.waitFor({ state: "detached" });
  const saved = page.locator('.surface-config[data-state="已完成"]').first();
  await saved.waitFor();
  check((await saved.getByRole("button").count()) === 0, "完成后不再可操作");
  check(!(await page.content()).includes(token), "凭据值不出现在界面记录里");
  await shot("secret-after");

  // 二、目录类配置同样在对话内完成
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

  // 三、设置页只剩模型配置与外观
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
