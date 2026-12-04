const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { chromium } = require("playwright-core");

const exec = promisify(execFile);
const title = "云仪 E2E";
const preference = "我偏好简短的周报";
const original = "请记住：" + preference;
const repeated = "记住，" + preference;
const timeout = 20_000;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function waitForDebugEndpoint(port) {
  const endpoint = `http://127.0.0.1:${port}/json/version`;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(500),
    }).catch(() => null);
    if (response?.ok) {
      const { webSocketDebuggerUrl } = await response.json();
      if (webSocketDebuggerUrl) return webSocketDebuggerUrl;
    }
    await delay(150, undefined, { ref: false });
  }
  throw new Error("等待测试窗口的 WebView2 调试连接超时");
}

async function openWindow(binary, directory, profile) {
  const port = await freePort();
  const child = spawn(binary, {
    env: {
      ...process.env,
      YUNYI_DATA_DIR: path.join(directory, "data"),
      WEBVIEW2_USER_DATA_FOLDER: path.join(directory, profile),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
    },
    stdio: "ignore",
  });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const app = { child, exit, browser: null };
  try {
    const endpoint = await Promise.race([
      waitForDebugEndpoint(port),
      exit.then(({ code, signal }) => {
        throw new Error(`测试窗口在连接前退出（${code ?? signal}）`);
      }),
    ]);
    app.browser = await chromium.connectOverCDP(endpoint, { timeout });
    const [context] = app.browser.contexts();
    app.page = context.pages()[0] ?? (await context.waitForEvent("page", { timeout }));
    app.page.setDefaultTimeout(timeout);
    await app.page.getByText("本地核心已连接", { exact: true }).waitFor();
    return app;
  } catch (error) {
    await stopWindow(app);
    throw error;
  }
}

async function stopWindow({ child, browser, exit }) {
  try {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      await exec("taskkill.exe", ["/T", "/F", "/PID", String(child.pid)], {
        timeout,
        windowsHide: true,
      }).catch(async (error) => {
        if (child.exitCode === null && child.signalCode === null) throw error;
      });
      await exit;
    }
  } finally {
    await browser?.close();
  }
}

async function quitFromTray(app, python) {
  try {
    await exec(
      python,
      [path.join(__dirname, "../support", "quit-e2e-tray.py"), title, String(app.child.pid)],
      { timeout: 35_000, windowsHide: true },
    );
  } catch (error) {
    const reason = error.killed ? "Windows 托盘自动化超时" : error.message;
    throw new Error(reason, { cause: error.stderr || error });
  }
  const { code, signal } = await Promise.race([
    app.exit,
    delay(timeout, undefined, { ref: false }).then(() => {
      throw new Error("点击托盘退出后，测试进程仍在运行");
    }),
  ]);
  assert.equal(code, 0, `托盘退出异常（${signal ?? code}）`);
}

async function send(page, question, reply) {
  await page.getByRole("textbox", { name: "消息" }).fill(question);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByText(reply, { exact: true }).waitFor();
}

async function verifyRestoredPreference(page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByText("记忆与记录", { exact: true }).click();
  const records = page.locator("article").filter({
    has: page.getByText(preference, { exact: true }),
  });
  await records.first().waitFor();
  assert.equal(await records.count(), 1, "相同偏好应只保留一条记录");
  await records.getByText(/^全局 · 启用 · /).waitFor();

  await records.getByRole("button", { name: "查看来源" }).click();
  const source = page.locator('article.highlight[data-author="user"]');
  await source.waitFor();
  const sourceText = await source.locator(".body").textContent();
  assert.equal(sourceText, original, "偏好来源应指向首次发送的原话");
}

async function main() {
  const [binary, python] = process.argv.slice(2);
  assert(
    process.platform === "win32" && binary && python &&
      path.basename(binary).toLowerCase() === "yunyi-e2e.exe",
    "用法：npm run test:e2e:memory -- <yunyi-e2e.exe 路径> <装有 pywinauto 的 Python 路径>",
  );
  const executable = path.resolve(binary);
  await fs.access(executable);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "yunyi-memory-e2e-"));
  let app;
  try {
    app = await openWindow(executable, directory, "webview-first");
    await send(app.page, original, "已记住：" + preference);
    await send(app.page, repeated, "已保存过这条偏好：" + preference);
    await quitFromTray(app, python);
    await stopWindow(app);
    app = await openWindow(executable, directory, "webview-restarted");
    await verifyRestoredPreference(app.page);
    await quitFromTray(app, python);
    console.log("通过：重复保存后只保留一条启用偏好，托盘退出并重启后仍定位到首次原话。");
  } finally {
    if (app) await stopWindow(app);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
