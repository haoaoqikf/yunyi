/**
 * 桌面界面验收运行器：按场景组装隔离安装目录、假供应商与 E2E 宿主，
 * 再运行对应的 verify-*.cjs 断言脚本；结束后清理进程并保留证据目录。
 *
 * 只使用专用 `yunyi-e2e.exe`（identifier app.yunyi.desktop.e2e），不触碰日常窗口。
 * 宿主与核心取自 `target/release` 与 `binaries/core`，不重新编译；核心目录与
 * 宿主同目录的 `core/` 组装，与安装版布局一致。
 *
 * 用法：node tests/desktop/verify-desktop-ui.cjs <views|surfaces|modal|config|real|real-execution> [证据目录]
 */

const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const net = require("node:net");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const root = path.join(__dirname, "..", "..");
const release = path.join(root, "apps", "desktop", "src-tauri", "target", "release");
const python = process.env.YUNYI_TEST_PYTHON || path.join(root, ".venv", "Scripts", "python.exe");
const deliverySupport = path.join(__dirname, "support");
const scenariosDir = path.join(__dirname, "scenarios");
const experiments = path.join(root, "experiments", "providers");
let port;

function allocatePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}
const scenarios = {
  delivery: {
    provider: [path.join(deliverySupport, "delivery-fixture.py")],
    script: path.join(deliverySupport, "delivery-native.cjs"),
    args: (ctx) => [ctx.data, ctx.out],
    restart: true,
    deliveryFixture: true,
  },
  "global-surface": {
    provider: [path.join(deliverySupport, "delivery-fixture.py"), "--global-surface-native"],
    script: "global-surface-native.cjs",
    args: (ctx) => [ctx.data, ctx.out],
    deliveryFixture: true,
  },
  "flow-design": {
    provider: [path.join(deliverySupport, "structured-fixture.py"), "--openui-check"],
    script: "flow-native.cjs",
    args: (ctx) => [ctx.out],
    deliveryFixture: true,
  },
  views: {
    provider: ["serve-fake-provider.py", "--tool", "views"],
    script: "verify-views.cjs",
    args: (ctx) => [ctx.out],
  },
  surfaces: {
    provider: ["serve-fake-provider.py", "--tool", "write", "--rounds", "1"],
    script: "verify-surfaces.cjs",
    args: (ctx) => [ctx.work, ctx.out],
  },
  modal: {
    provider: ["serve-fake-provider.py", "--tool", "trash", "--rounds", "1"],
    script: "verify-modal.cjs",
    args: (ctx) => [ctx.work, ctx.out],
  },
  config: {
    provider: ["serve-fake-provider.py", "--tool", "config"],
    script: "verify-config.cjs",
    args: (ctx) => [String(port), ctx.work, ctx.out],
  },
  resources: {
    // 资源面板不依赖模型：直接写入隔离数据，验证图片、PDF、网页与视频。
    seed: "seed-resources.py",
    script: "verify-resources.cjs",
    args: (ctx) => [ctx.data, ctx.out],
  },
  real: {
    // 真实供应商：复制日常配置，不启动假供应商，也绝不清理凭据条目。
    seed: path.join(experiments, "seed-real-provider.py"),
    script: path.join(experiments, "verify-real-ui.cjs"),
    args: (ctx) => [ctx.out],
  },
  "real-execution": {
    seed: path.join(experiments, "seed-real-provider.py"),
    seedArgs: ["--old-capability-replies"],
    script: path.join(experiments, "verify-real-ui.cjs"),
    args: (ctx) => [ctx.out, ctx.work],
    restart: true,
  },
};

async function freePort() {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
    signal: AbortSignal.timeout(500),
  }).catch(() => null);
  if (response?.ok) throw new Error(`调试端口 ${port} 已被占用，请先结束残留实例`);
}

async function waitDebugEndpoint(app, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (app.exitCode !== null || app.signalCode !== null) {
      throw new Error(`测试宿主在 WebView2 就绪前退出（${app.exitCode ?? app.signalCode}）`);
    }
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(500),
    }).catch(() => null);
    if (response?.ok) return;
    await delay(200, undefined, { ref: false });
  }
  throw new Error("等待测试窗口的 WebView2 调试连接超时");
}

function startProvider(script, args, log) {
  const absolute = path.isAbsolute(script) ? script : path.join(deliverySupport, script);
  const child = spawn(
    python,
    ["-X", "utf8", absolute, ...args],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  const stream = fs.createWriteStream(log);
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
    stream.write(chunk);
  });
  child.stderr.on("data", (chunk) => stream.write(chunk));
  return { child, ready: () => output.includes("ready"), output: () => output };
}

async function waitProvider(provider, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (provider.ready()) return;
    if (provider.child.exitCode !== null) {
      throw new Error("假供应商提前退出：" + provider.output());
    }
    await delay(100, undefined, { ref: false });
  }
  throw new Error("等待假供应商就绪超时：" + provider.output());
}

async function stopTree(pid) {
  if (!pid) return;
  await exec("taskkill.exe", ["/T", "/F", "/PID", String(pid)], {
    timeout: 20000,
    windowsHide: true,
  }).catch(() => null);
}

async function cleanupCredentials(code, dataDir) {
  const file = path.join(path.dirname(dataDir), "cleanup-vault.py");
  await fsp.writeFile(file, code, "utf8");
  await exec(python, ["-X", "utf8", file, dataDir], {
    timeout: 60000,
    windowsHide: true,
  }).catch((error) => console.warn("清理凭据失败：" + error.message));
}

const CLEANUP = (rootDir) => `
import sys
from pathlib import Path

sys.path.insert(0, r"${rootDir}/packages/core/src")
from yunyi_core.providers import Vault
from yunyi_core.storage import Store, setting

store = Store(Path(sys.argv[1]))
with store.connect() as db:
    namespace = setting(db, "vault")
    ids = [row[0] for row in db.execute("SELECT id FROM provider")]
    ids.append("github")
if namespace:
    vault = Vault("yunyi/" + namespace)
    for key in ids:
        vault.put(key, "")
`;

async function main() {
  const [name = "delivery", evidence] = process.argv.slice(2);
  const scenario = scenarios[name];
  assert.ok(scenario, `用法：node tests/desktop/verify-desktop-ui.cjs <${Object.keys(scenarios)}> [证据目录]`);
  const binary = path.join(release, "yunyi-e2e.exe");
  const installer = process.env.YUNYI_E2E_INSTALLER;
  const core = path.join(root, "apps", "desktop", "src-tauri", "binaries", "core");
  assert.ok(fs.existsSync(binary), "缺少 yunyi-e2e.exe，请先构建桌面宿主");
  assert.ok(fs.existsSync(path.join(core, "yunyi-core.exe")), "缺少伴随核心，请先运行 prepare-desktop.py");
  assert.ok(fs.existsSync(path.join(root, "apps", "desktop", "dist", "index.html")), "缺少界面构建产物，请先运行 npm run build");
  port = await allocatePort();
  await freePort();

  const base = evidence ? path.resolve(evidence) : path.join(root, ".tools");
  await fsp.mkdir(base, { recursive: true });
  const run = scenario.deliveryFixture
    ? await fsp.mkdtemp(path.join(base, "yunyi-delivery-"))
    : evidence ? base : path.join(base, `ui-${name}-${Date.now()}`);
  const ctx = {
    install: path.join(run, "install"),
    data: path.join(run, "data"),
    work: path.join(run, "work"),
    profile: path.join(run, "webview"),
    out: path.join(run, "out"),
  };
  for (const dir of [ctx.install, ctx.work, ctx.out]) {
    await fsp.mkdir(dir, { recursive: true });
  }
  if (installer) {
    assert.match(path.basename(installer), /^云仪 E2E_.*-setup\.exe$/i, "必须使用隔离 E2E 安装包");
    await exec(path.resolve(installer), ["/S", `/D=${ctx.install}`], {
      timeout: 180000, windowsHide: true, windowsVerbatimArguments: true,
    });
    assert.ok(fs.existsSync(path.join(ctx.install, "yunyi-e2e.exe")), "安装目录中缺少 E2E 宿主");
  } else {
    await fsp.copyFile(binary, path.join(ctx.install, "yunyi-e2e.exe"));
    await fsp.copyFile(
      path.join(release, "WebView2Loader.dll"),
      path.join(ctx.install, "WebView2Loader.dll"),
    );
    await fsp.cp(core, path.join(ctx.install, "core"), { recursive: true });
  }

  let provider = null;
  let app = null;
  try {
    if (scenario.deliveryFixture) {
      const fixture = path.join(run, "fixture");
      await exec(python, [
        "-m", "PyInstaller", "--noconfirm", "--distpath", fixture,
        "--workpath", path.join(run, "fixture-build"), path.join(deliverySupport, "delivery-core.spec"),
      ], {
        timeout: 600000, windowsHide: true, maxBuffer: 6 * 1024 * 1024,
        env: { ...process.env, YUNYI_CORE_ONEFILE: "0" },
      });
      const isolatedCore = path.join(ctx.install, "core");
      await fsp.rm(isolatedCore, { recursive: true, force: true });
      await fsp.cp(path.join(fixture, "core"), isolatedCore, { recursive: true });
    }
    if (scenario.seed) {
      await exec(
        python,
        [
          "-X", "utf8", (path.isAbsolute(scenario.seed) ? scenario.seed : path.join(deliverySupport, scenario.seed)),
          "--data-dir", ctx.data,
          ...(scenario.seedArgs ?? ["--workspace", ctx.work]),
        ],
        { timeout: 120000, windowsHide: true },
      );
    } else {
      provider = startProvider(
        scenario.provider[0],
        [
          ...scenario.provider.slice(1),
          "--data-dir", ctx.data,
          ...(scenario.provider[0].includes("fake-provider")
            ? ["--workspace", ctx.work]
            : []),
        ],
        path.join(run, "provider.log"),
      );
      await waitProvider(provider, 120000);
    }

    const environment = {
      ...process.env,
      YUNYI_DATA_DIR: ctx.data,
      WEBVIEW2_USER_DATA_FOLDER: ctx.profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`,
      NO_PROXY: scenario.deliveryFixture ? "127.0.0.1,localhost" : (process.env.NO_PROXY || "")
        .split(",")
        .filter((item) => item.trim() !== "[::1]")
        .join(","),
      ...(scenario.deliveryFixture ? { YUNYI_E2E_NATIVE_REVEAL: "1" } : {}),
    };
    const launch = () => spawn(path.join(ctx.install, "yunyi-e2e.exe"), [], {
      env: environment,
      stdio: "ignore",
    });
    async function verify(extra = []) {
      app = launch();
      await Promise.race([
        waitDebugEndpoint(app, 120000),
        new Promise((_, reject) => app.once("error", reject)),
      ]);
      const child = execFile(
        process.execPath,
        [path.isAbsolute(scenario.script) ? scenario.script : path.join(scenariosDir, scenario.script),
          ...scenario.args(ctx), ...extra],
        { timeout: scenario.restart ? 720000 : 240000, windowsHide: true,
          env: { ...process.env, YUNYI_E2E_PORT: String(port), YUNYI_E2E_HOST_PID: String(app.pid) } },
      );
      child.stdout.pipe(process.stdout);
      child.stderr.pipe(process.stderr);
      await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(`${scenario.script} 退出码 ${code}`)),
        );
      });
    }
    await verify();
    if (scenario.restart) {
      await stopTree(app.pid);
      await freePort();
      await verify(["restart"]);
    }
    console.log(`通过：${name}（证据目录 ${run}）`);
  } finally {
    await stopTree(app?.pid);
    await stopTree(provider?.child?.pid);
    // 真实供应商与日常安装共用凭据命名空间，删条目会删掉用户的密钥。
    if (!scenario.seed && !scenario.deliveryFixture) await cleanupCredentials(CLEANUP(root), ctx.data);
    if (installer) {
      const uninstaller = path.join(ctx.install, "uninstall.exe");
      if (fs.existsSync(uninstaller)) {
        await exec(uninstaller, ["/S"], { timeout: 60000, windowsHide: true });
      }
    }
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
