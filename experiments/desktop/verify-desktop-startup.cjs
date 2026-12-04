// 启动 Windows 隔离安装版，测量最近对话、可发送与真实托盘重开的耗时。
const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { chromium } = require("playwright-core");

const exec = promisify(execFile);
const history = "已记住：启动验收恢复最近对话";
const question = "请记住：启动验收恢复最近对话";
const title = "云仪 E2E";
const timeout = 15_000;

async function portForWebview() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function debugResponse(port) {
  return fetch(`http://127.0.0.1:${port}/json/version`, {
    signal: AbortSignal.timeout(200),
  }).catch(() => null);
}

async function waitForEndpoint(port, child) {
  const expiry = performance.now() + timeout;
  while (performance.now() < expiry && child.exitCode === null) {
    const response = await debugResponse(port);
    if (response?.ok) {
      const { webSocketDebuggerUrl } = await response.json();
      if (webSocketDebuggerUrl) return webSocketDebuggerUrl;
    }
    await delay(20);
  }
  throw new Error("测试安装版未能启动 WebView2");
}

async function launch(binary, directory, python) {
  const port = await portForWebview();
  const start = performance.now();
  const child = spawn(binary, {
    env: {
      ...process.env,
      YUNYI_DATA_DIR: path.join(directory, "data"),
      WEBVIEW2_USER_DATA_FOLDER: path.join(directory, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
    },
    stdio: "ignore",
  });
  const exited = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
  let browser;
  async function native(...args) {
    return exec(
      python,
      [
        path.join(__dirname, "../../tests/desktop/support/quit-e2e-tray.py"),
        title,
        String(child.pid),
        ...args,
      ],
      {
        windowsHide: true,
        timeout: 120_000,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      },
    );
  }
  async function stop() {
    if (child.exitCode === null) {
      try {
        await native("process");
        assert.equal(
          await Promise.race([exited, delay(5000, -1, { ref: false })]),
          0,
        );
      } catch {
        await exec("taskkill.exe", ["/T", "/F", "/PID", String(child.pid)], {
          timeout,
          windowsHide: true,
        }).catch(() => {});
        await exited;
      }
    }
    await browser?.close();
    for (
      let attempt = 0;
      attempt < 50 && (await debugResponse(port));
      attempt++
    )
      await delay(35);
    // 宿主可能先于 WebView2 释放同一配置目录的锁。
    await delay(250);
  }
  try {
    const endpoint = await Promise.race([
      waitForEndpoint(port, child),
      exited.then((code) => {
        throw new Error("测试进程已退出 " + code);
      }),
    ]);
    browser = await chromium.connectOverCDP(endpoint, { timeout });
    const [context] = browser.contexts();
    const page =
      context.pages()[0] ?? (await context.waitForEvent("page", { timeout }));
    page.setDefaultTimeout(timeout);
    return { page, start, stop, native };
  } catch (error) {
    await stop();
    throw error;
  }
}

function summarize(samples) {
  const sorted = samples.toSorted((left, right) => left - right);
  return {
    min: sorted[0],
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
  };
}

async function readFirstFrame(app) {
  await app.page.locator('html[lang="zh-CN"]').waitFor({ state: "attached" });
  return app.page.evaluate(
    ({ origin, history, timeout }) =>
      new Promise((resolve, reject) => {
        const times = {};
        const mark = (key, visible) => {
          if (visible && times[key] === undefined)
            times[key] = Math.round(
              performance.timeOrigin + performance.now() - origin,
            );
        };
        const tick = setInterval(() => {
          mark(
            "input",
            document.querySelector(".composer textarea")?.getClientRects()
              .length,
          );
          mark(
            "recent",
            [...document.querySelectorAll(".thread .body")].some(
              (node) =>
                node.textContent === history && node.getClientRects().length,
            ),
          );
          const layout = document.querySelector(".layout");
          mark(
            "ready",
            layout?.dataset.connection === "ready" ||
              layout?.querySelector("footer")?.textContent.trim() ===
                "本地核心已连接",
          );
          if (Object.keys(times).length === 3) {
            clearInterval(tick);
            clearTimeout(deadline);
            resolve(times);
          }
        }, 16);
        const deadline = setTimeout(() => {
          clearInterval(tick);
          reject(new Error("等待界面计时点超时：" + JSON.stringify(times)));
        }, timeout);
      }),
    { origin: performance.timeOrigin + app.start, history, timeout },
  );
}

async function newAppearanceChecks(app) {
  const page = app.page;
  const input = page.getByRole("textbox", { name: "消息" });
  const draft = "验收中的草稿";
  await input.fill(draft);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const appearance = page.getByRole("combobox", { name: "外观" });
  await appearance.selectOption("dark");
  assert.equal(
    await page.locator("html").getAttribute("data-appearance"),
    "dark",
  );
  await page.getByRole("button", { name: "返回对话" }).click();
  assert.equal(await input.inputValue(), draft);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await appearance.selectOption("system");
  await page.getByRole("button", { name: "返回对话" }).click();
  await input.fill("");
}

async function measure(
  binary,
  python,
  directory,
  count,
  mode,
  oldBinary,
  cold,
) {
  const initial = {};
  let tray;
  let app;
  try {
    if (oldBinary) {
      app = await launch(binary, path.join(directory, "first-install"), python);
      await app.page.getByText("今天想聊些什么？", { exact: true }).waitFor();
      initial.fresh_ready_ms = Math.round(performance.now() - app.start);
      await app.stop();
      app = null;
    }
    app = await launch(oldBinary ?? binary, directory, python);
    const time = await app.page
      .getByText("本地核心已连接", { exact: true })
      .waitFor()
      .then(() => Math.round(performance.now() - app.start));
    if (!oldBinary) initial.fresh_ready_ms = time;
    else initial.old_fresh_ready_ms = time;
    const input = app.page.getByRole("textbox", { name: "消息" });
    await input.fill(question);
    await input.press("Enter");
    await app.page.getByText(history, { exact: true }).waitFor();
    if (mode === "candidate" && !oldBinary) await waitForSnapshot(directory);
    await app.stop();
    app = null;
    if (oldBinary) {
      app = await launch(binary, directory, python);
      initial.upgrade_ms = await readFirstFrame(app);
      await waitForSnapshot(directory);
      await newAppearanceChecks(app);
      await app.stop();
      app = null;
    }
    for (let index = cold.length; index < count; index++) {
      app = await launch(binary, directory, python);
      const sample = await readFirstFrame(app);
      cold.push(sample);
      process.stdout.write(
        JSON.stringify({ mode, cold: index + 1, ...sample }) + "\n",
      );
      if (index === count - 1) break;
      await app.stop();
      app = null;
    }
    app ??= await launch(binary, directory, python);
    await app.page.getByText(history, { exact: true }).waitFor();
    const editor = app.page.getByRole("textbox", { name: "消息" });
    await editor.fill("托盘恢复草稿");
    tray = JSON.parse(
      (await app.native("benchmark", String(count))).stdout.trim(),
    );
    assert.equal(tray.length, count);
    assert.equal(await editor.inputValue(), "托盘恢复草稿");
    assert.equal(await app.page.getByText(history, { exact: true }).count(), 1);
    return {
      initial,
      cold,
      tray,
      summary: {
        recent: summarize(cold.map((sample) => sample.recent)),
        ready: summarize(cold.map((sample) => sample.ready)),
        input: summarize(cold.map((sample) => sample.input)),
        tray: summarize(tray),
      },
    };
  } finally {
    if (app) await app.stop();
  }
}

async function waitForSnapshot(directory) {
  const snapshot = path.join(directory, "data", "startup-preview-v1.json");
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fs.stat(snapshot).catch(() => null)) return;
    await delay(20);
  }
  throw new Error("已确认的时间线尚未写入启动快照");
}

async function main() {
  const [mode, executable, python, output, runs = "20", old] =
    process.argv.slice(2);
  assert(
    process.platform === "win32" &&
      ["baseline", "candidate"].includes(mode) &&
      executable &&
      path.basename(executable).toLowerCase() === "yunyi-e2e.exe" &&
      python &&
      output &&
      /^\d+$/.test(runs) &&
      Number(runs) > 0,
    "用法：node experiments/desktop/verify-desktop-startup.cjs <baseline|candidate> <yunyi-e2e.exe> <带 pywinauto 的 Python> <报告路径> [次数] [旧版测试 exe]",
  );
  if (old) assert.equal(path.basename(old).toLowerCase(), "yunyi-e2e.exe");
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "yunyi-startup-e2e-"),
  );
  try {
    const cold = [];
    if (process.env.YUNYI_STARTUP_COLD_LOG) {
      const lines = (
        await fs.readFile(process.env.YUNYI_STARTUP_COLD_LOG, "utf8")
      ).split(/\r?\n/);
      for (const line of lines.filter((line) => line.startsWith('{"mode":'))) {
        const sample = JSON.parse(line);
        if (sample.mode === mode && sample.cold === cold.length + 1)
          cold.push(sample);
      }
      assert.ok(cold.length <= Number(runs));
    }
    const result = await measure(
      path.resolve(executable),
      path.resolve(python),
      directory,
      Number(runs),
      mode,
      old && path.resolve(old),
      cold,
    );
    await fs.writeFile(output, JSON.stringify(result, null, 2));
    console.log(
      JSON.stringify({ mode, initial: result.initial, ...result.summary }),
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 8 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
