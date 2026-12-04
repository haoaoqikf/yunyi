/**
 * 桌面验收：不可逆操作以弹窗独占呈现，关闭不等于拒绝，关闭后原位保留待确认实例并可再次打开。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `tests/desktop/support/serve-fake-provider.py --tool trash --rounds 1` 准备，工作目录里有
 * `1-旧稿1.txt`。脚本先在对话里开启「移入回收站前必须问我」，再触发删除；
 * 删除属于受全局授权约束的本地文件能力，弹窗与授权卡会同时出现。
 *
 * 用法：node tests/desktop/scenarios/verify-modal.cjs <工作目录> [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
const { captureAppearance } = require("./capture-desktop-appearance.cjs");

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
  if (!work) throw new Error("用法：node tests/desktop/scenarios/verify-modal.cjs <工作目录> [输出目录]");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    throw new Error("缺少构建产物，请先运行 npm run build");
  }
  const target = path.join(work, "1-旧稿1.txt");
  check(fs.existsSync(target), "验收前旧稿存在");

  const port = process.env.YUNYI_E2E_PORT || "39333";
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30000);
  if (!process.env.YUNYI_E2E_INSTALLER) await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");

  async function send(text) {
    await page.fill("textarea", text);
    await page.waitForFunction(
      () => !document.querySelector('button[aria-label="发送"]').disabled,
      null,
      { timeout: 45000 },
    );
    await page.press("textarea", "Enter");
  }

  // 开启删除前的强制确认；这条设置本身不经过模型。
  await send("移入回收站前必须问我");
  await page.getByText("移入回收站前会请你确认。", { exact: true }).waitFor();

  await send("把旧稿删掉");

  const dialog = page.locator("dialog.surface-modal");
  await dialog.waitFor();
  check(
    (await dialog.innerText()).includes("确认将文件移入回收站"),
    "弹窗显示不可逆操作的确认",
  );
  check((await dialog.innerText()).includes("1-旧稿1.txt"), "弹窗显示要删除的目标");
  check(
    (await dialog.evaluate((element) => element.contains(document.activeElement))) === true,
    "焦点进入弹窗",
  );
  check(
    (await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "关闭",
    "初始焦点在关闭上，而不是执行动作",
  );
  await page.screenshot({ path: path.join(out, "yunyi-modal.png") });
  shots.push(path.join(out, "yunyi-modal.png"));
  shots.push(...await captureAppearance(page, out, "approval"));

  // Esc 只关闭：不产生决定，文件仍在原处。
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  check(fs.existsSync(target), "关闭弹窗没有产生删除");
  const placeholder = page.locator(".surface-placeholder");
  await placeholder.waitFor();
  check(
    (await placeholder.innerText()).includes("这项操作需要单独确认"),
    "关闭后原位保留待确认实例",
  );

  // 从原位再次打开，内容与关闭前一致，然后选择取消。
  await placeholder.getByRole("button", { name: "打开确认" }).click();
  await dialog.waitFor();
  check(
    (await dialog.innerText()).includes("确认将文件移入回收站"),
    "再次打开内容一致",
  );
  await dialog.getByRole("button", { name: "取消此操作" }).click();
  await dialog.waitFor({ state: "detached" });
  check(fs.existsSync(target), "取消后文件没有被删除");
  const decision = page.getByRole("region", { name: "任务决策" });
  await decision.getByText("取消此操作", { exact: true }).waitFor();
  check(await decision.getByRole("button").count() === 0, "拒绝结果写回实例并移除动作");

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  // CDP 连接仍可能持有句柄，交由外层运行器清理测试宿主。
  process.exit(1);
});
