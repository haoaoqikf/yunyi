/** Chromium 验证：用跨进程的真实核心，只替代 Tauri 传输与 Windows 系统入口。 */
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { chromium } = require("playwright-core");
const { delivery } = require("../scenarios/delivery.cjs");
const roles = /^(finance|inspection|school|rail|ai-research|city)-review$/.exec(process.argv[2])?.[1];
const rolesConfigurations = {
  city: ["city-fixture.py", "../scenarios/city-review.cjs", "cityReview"],
  "ai-research": ["ai-workbench-fixture.py", "../scenarios/ai-research-review.cjs", "aiResearchReview"],
  rail: ["rail-fixture.py", "../scenarios/rail-review.cjs", "railReview"],
  finance: ["finance-fixture.py", "../scenarios/finance-review.cjs", "financeReview"],
  inspection: ["inspection-fixture.py", "./inspection-browser.cjs", "inspectionReview"],
  school: ["../scenarios/school-fixtures.py", "../scenarios/school-review.cjs", "schoolReview"],
};
const runSupplyReview = process.argv[2] === "supply-review";
const runWorkbench = process.argv[2] === "workbench";
const runCeoReview = process.argv[2] === "ceo-review";
const runStartupScene = process.argv[2] === "startup-scene";
const runReleaseReview = process.argv[2] === "release-review";
const runParallelChat = process.argv[2] === "parallel-chat";
const runGlobalSurface = process.argv[2] === "global-surface";
const runDiscoveryValue = process.argv[2] === "discovery-value";
const runDiscovery = process.argv[2] === "discovery";
const runAcp = process.argv[2] === "acp-default";
const runSuggestions = process.argv[2] === "suggestions";
const runBusinessShell = process.argv[2] === "business-shell";
const runClipboard = process.argv[2] === "clipboard";
const runFlowDesign = process.argv[2] === "flow-design";
const runOpenUI = process.argv[2] === "openui";
const runProgress = process.argv[2] === "progress";
const runProgressive = process.argv[2] === "progressive";
const runApprovedDesign = process.argv[2] === "approved-design";
const runComposition = process.argv[2] === "composition";
const matrixGroup = /^matrix-(data|engineering|interaction)$/.exec(process.argv[2])?.[1];
const soloGroup = /^solo-charts-(cartesian|distribution|engineering)$/.exec(process.argv[2])?.[1];
const pairGroup = /^pairs-(statistical|mixed|engineering)$/.exec(process.argv[2])?.[1];
const runOrchestration = process.argv[2] === "surface-orchestration";
const runExecutionScene = process.argv[2] === "execution-scene";
const runIntentComposition = process.argv[2] === "intent-composition";
const runWorkflowRecovery = process.argv[2] === "workflow-recovery";
const runIntentWorkspace = process.argv[2] === "intent-workspace";
const runScrollPerformance = process.argv[2] === "scroll-performance";
const runReadingPolish = process.argv[2] === "reading-polish";
const runBars = process.argv[2] === "bars";
const runCoordinateVisual = process.argv[2] === "coordinate-visual";
const runStatistics = process.argv[2] === "statistics";
const runVisualWorkspace = process.argv[2] === "visual-workspace";
const runVisualLive = process.argv[2] === "visual-live";
const runResearchHandoffLive = runVisualLive && process.env.YUNYI_VISUAL_CASE === "discovery-handoff-live";
const runDiscoveryLive = runVisualLive && /^discovery-(?:indicator-)?live$/.test(process.env.YUNYI_VISUAL_CASE);
const liveKey = runVisualLive ? process.env.OPENCODE_GO_API_KEY : undefined;
if (runVisualLive && !liveKey) throw new Error("缺少 OPENCODE_GO_API_KEY，未运行真实模型");
delete process.env.OPENCODE_GO_API_KEY;
const repo = path.resolve(__dirname, "../../..");
const dist = path.resolve(process.env.YUNYI_E2E_DIST || path.join(repo, "apps/desktop/dist"));
const python = process.env.YUNYI_TEST_PYTHON || "python";
const types = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8" };
const { app: { security: { csp } } } = require("../../../apps/desktop/src-tauri/tauri.conf.json");

const visualTimeout = 400000;

function start(script, data, onEvent = () => {}, extra = []) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(all|no)_proxy$/i.test(key) && (script === "visual-live-core.py" || !/^https?_proxy$/i.test(key))));
  env.NO_PROXY = "127.0.0.1,localhost";
  if (script === "visual-live-core.py") {
    env.OPENCODE_GO_API_KEY = liveKey;
    if (["automatic-visual-live","spatial-canvas-live"].includes(env.YUNYI_VISUAL_CASE) && env.YUNYI_AUTO_BASELINE_SOURCE)
      env.PYTHONPATH = [path.resolve(env.YUNYI_AUTO_BASELINE_SOURCE),env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  }
  const child = spawn(python, ["-X", "utf8", path.join(__dirname, script), "--data-dir", data,
    ...(runSuggestions ? ["--suggestions"] : []),
    ...(runDiscovery ? ["--discovery"] : []),
    ...(runDiscoveryValue ? ["--discovery-value"] : []),
    ...(runGlobalSurface ? ["--global-surface"] : []),
    ...(runWorkbench ? ["--workbench"] : []),
    ...(runCeoReview ? ["--ceo-review"] : []),
    ...(runStartupScene && script === "delivery-fixture.py" ? ["--startup-scene"] : []),
    ...(runParallelChat ? ["--parallel-chat"] : []),
    ...(runReleaseReview && script === "delivery-fixture.py" ? ["--release-review"] : []),
    ...((runOpenUI || runFlowDesign) && script === "structured-fixture.py" ? ["--openui-check"] : []),
    ...(runApprovedDesign && script === "structured-fixture.py" ? ["--approved-design"] : []),
    ...(runProgressive && script === "structured-fixture.py" ? ["--progressive"] : []),
    ...(runComposition && script === "statistics-fixture.py" ? ["--composition"] : []),
    ...(runOrchestration && script === "statistics-fixture.py" ? ["--surface-orchestration"] : []),
    ...(runExecutionScene && script === "statistics-fixture.py" ? ["--execution-scene"] : []),
    ...(runIntentComposition && script === "statistics-fixture.py" ? ["--intent-composition"] : []),
    ...(runIntentWorkspace && script === "statistics-fixture.py" ? ["--intent-workspace"] : []),
    ...(runWorkflowRecovery && script === "statistics-fixture.py" ? ["--workflow-recovery"] : []),
    ...(runScrollPerformance && script === "statistics-fixture.py" ? ["--scroll-performance"] : []),
    ...(runReadingPolish && script === "statistics-fixture.py" ? ["--reading-polish"] : []),
    ...(runCoordinateVisual && script === "statistics-fixture.py" ? ["--coordinate-visual"] : []),
    ...(runBars && script === "statistics-fixture.py" ? ["--bars"] : []),
    ...(matrixGroup && script === "statistics-fixture.py" ? ["--matrix", matrixGroup] : []),
    ...(soloGroup && script === "statistics-fixture.py" ? ["--solo-charts", soloGroup] : []),
    ...(pairGroup && script === "statistics-fixture.py" ? ["--pairs", pairGroup] : []),
    ...(runProgress && ["delivery-fixture.py","delivery-core.py"].includes(script) ? ["--progress"] : []),
    ...(runBusinessShell && script === "delivery-fixture.py" ? ["--business-shell"] : []), ...extra],
    { env });
  const pending = new Map();
  const stdout = readline.createInterface({ input: child.stdout });
  if (!runVisualLive) child.stderr.pipe(process.stderr);
  else readline.createInterface({ input: child.stderr }).on("line", (line) => {
    if (/^AUTO_BENCH verified baseline core import$/.test(line)
      || /^VISUAL_DIAG error=[A-Za-z]+ http=(?:[0-9]{3}|none) tool=(?:create_web_artifact|create_text_artifact|none)$/.test(line)
      || /^VISUAL_SPEED chart batch retry missing=\d+ invalid=\d+ accepted=\d+$/.test(line)
      || /^VISUAL_SPEED tools=[0-9]+ bytes=[0-9]+ thinking=(?:True|False)$/.test(line)
      || /^VISUAL_HTTP (?:request|response=[0-9]{3})$/.test(line)
      || /^VISUAL_POLICY thinking=(?:True|False) explicit_cap=(?:True|False) stream=(?:True|False)$/.test(line)
      || /^WEB_LIVE (?:search_web|web_fetch) (?:start|(?:usable|empty|unavailable) ms=\d+)$/.test(line)
      || /^WEB_BATCH_LIVE public web (?:foreground|discovery)-(?:search|read|pipeline) requested=\d+ usable=\d+ finished=\d+ first_ms=(?:none|\d+) total_ms=\d+$/.test(line)
      || /^DISCOVERY_LIVE tool=(?:search_web|web_fetch|fetch_world_bank) stage=[A-Za-z]+$/.test(line)
      || /^DISCOVERY_LIVE discovery (?:exploration|intent|rank): [A-Za-z0-9,:-]+$/.test(line)
      || /^VISUAL_PANEL native_panel missing=(?:(?:panel|chart|diagram|slider|requested_kind),?){1,4} text=\d+$/.test(line))
      console.error(line);
  });
  let readyResolve;
  let readyReject;
  let readyTimer;
  let diagnostics = "";
  let accepting = true;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve; readyReject = reject;
    readyTimer = setTimeout(() => reject(new Error("测试进程启动超时：" + script)), 20000);
  });
  const settled = (error) => {
    accepting = false;
    clearTimeout(readyTimer);
    readyReject(error);
    for (const p of pending.values()) {
      clearTimeout(p.timer); p.reject(error);
    }
    pending.clear();
  };
  child.on("error", settled);
  child.stdin.on("error", settled);
  child.on("exit", (code) => settled(new Error(`测试进程退出：${script} (${code}) ${diagnostics}`)));
  child.stderr.on("data", (chunk) => { if (!runVisualLive) diagnostics = (diagnostics + chunk).slice(-2000); });
  stdout.on("line", (line) => {
    let packet;
    try { packet = JSON.parse(line); } catch { if (line !== "ready") return; }
    if (line === "ready" || packet?.name === "ready") {
      clearTimeout(readyTimer); readyResolve();
    } else if (packet?.kind === "event") {
      onEvent(packet);
    } else if (packet?.kind === "response" && pending.has(packet.id)) {
      const p = pending.get(packet.id);
      pending.delete(packet.id); clearTimeout(p.timer); p.resolve(packet);
    }
  });
  return {
    ready,
    request(packet) {
      if (!accepting || !child.stdin.writable) return Promise.reject(new Error("测试核心传输已关闭"));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(packet.id); reject(new Error("核心请求超时：" + packet.method)); }, runVisualLive ? visualTimeout + 10000 : 24000);
        pending.set(packet.id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify(packet) + "\n");
      });
    },
    async crash() {
      accepting = false;
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      const exit = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGKILL");
      await exit;
    },
    async close() {
      accepting = false;
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      const exit = new Promise((resolve) => child.once("exit", resolve));
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 5000);
      try { await exit; } finally { clearTimeout(kill); }
    },
  };
}
async function main() {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), runVisualLive ? "yunyi-visual-live-" : "yunyi-delivery-"));
  const data = path.join(run, "data");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const file = path.resolve(dist, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end(); return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Content-Security-Policy": csp });
    fs.createReadStream(file).pipe(res);
  });
  let provider, core, browser, page;
  const events = [];
  let withheldEvents = null;
  const forward = (packet) => {
    if (withheldEvents) {
      withheldEvents.push(packet);
      return;
    }
    if (runSuggestions || runDiscovery || runResearchHandoffLive || runGlobalSurface || runCeoReview) events.push(packet);
    if (page) void page.evaluate((event) => window.__deliveryDispatch?.(event), packet).catch(() => {});
  };
  let failed = true;
  try {
    let supplyFiles = [];
    if (runSupplyReview) {
      const generated = spawnSync(python, ["-X", "utf8", path.join(__dirname, "supply-fixture.py"), path.join(run, "input")],
        { encoding: "utf8" });
      assert.equal(generated.status, 0, generated.stderr || String(generated.error));
      supplyFiles = generated.stdout.trim().split(/\r?\n/);
      assert.equal(supplyFiles.length, 6);
    }
    if (!runVisualLive && !runVisualWorkspace && !runSupplyReview && !roles) {
      provider = start((runOrchestration || runExecutionScene || runIntentComposition || runIntentWorkspace || runWorkflowRecovery || runScrollPerformance || runReadingPolish || runBars || runCoordinateVisual || runStatistics || runComposition || matrixGroup || pairGroup || soloGroup) ? "statistics-fixture.py" : (runApprovedDesign || runProgressive || runOpenUI || runFlowDesign) ? "structured-fixture.py" : "delivery-fixture.py", data);
      await provider.ready;
    }
    core = start(runVisualWorkspace ? "visual-workspace-core.py" : runVisualLive ? "visual-live-core.py" : runSupplyReview ? "supply-core.py" : roles ? "roles-core.py" : "delivery-core.py", data, forward, roles === "inspection" ? ["--fail-first-plan"] : roles === "rail" ? ["--slow-rail"] : roles === "ai-research" ? ["--slow-research"] : roles === "city" ? ["--slow-city"] : []);
    await core.ready;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({ executablePath: process.env.YUNYI_TEST_CHROMIUM || undefined,
      ...(process.env.YUNYI_HTML_ESCAPE === "1" || process.env.YUNYI_VISUAL_CASE === "html-escape-live"
        ? {args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]} : {}) });
    page = await browser.newPage({
      viewport: {width: 1360, height: 900},
      deviceScaleFactor: Number(process.env.YUNYI_TEST_DEVICE_SCALE || 1),
    });
    const errors = [];
    const calls = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let hold = null, connected = true, holdDiscovery = runDiscovery;
    function holdResponse(predicate, { holdEvents = false } = {}) {
      assert.equal(hold, null);
      let arrive, release;
      const arrived = new Promise(resolve => { arrive = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      hold = { predicate, arrive, release: wait, holdEvents };
      return { arrived, release };
    }
    await page.exposeBinding("__deliveryCoreRequest", async ({frame}, request) => {
      assert.equal(frame, page.mainFrame());
      if (runOrchestration || roles === "city" || runSuggestions || runDiscovery || runResearchHandoffLive || runGlobalSurface || runParallelChat || runReleaseReview || runWorkbench || runStartupScene || runCeoReview || matrixGroup || runReadingPolish || runBusinessShell || runIntentWorkspace || runWorkflowRecovery || runExecutionScene) calls.push(request);
      if (!connected) throw Error("测试传输已断开");
      const latch = hold?.predicate(request) ? hold : null;
      if (latch) hold = null;
      if (latch?.holdEvents) {
        // Surface changes arrive both as a reply and as core events. Hold both
        // at the browser transport without changing what the real core does.
        assert.equal(withheldEvents, null);
        withheldEvents = [];
      }
      try {
        const response = await core.request(request);
        if (latch) {
          latch.arrive(response);
          await latch.release;
        }
        if (holdDiscovery && request.method === "timeline" && response.result?.discovery) {
          return { ...response, result: { ...response.result, discovery: { items: [] } } };
        }
        return response;
      } finally {
        if (latch?.holdEvents) {
          const queued = withheldEvents;
          withheldEvents = null;
          queued.forEach(forward);
        }
      }
    });
    await page.addInitScript(({orchestrate}) => {
      if (window !== window.top) return;
      window.__nativePreviewOps = [];
      window.__nativeCaptionOps = [];
      let callback = 0;
      const callbacks = new Map(), listeners = new Map();
      window.__deliveryDispatch = (payload, name = "core-event") => {
        for (const [id, info] of listeners) if (info.event === name) {
          callbacks.get(info.handler)?.({ event: info.event, id, payload });
        }
      };
      window.__TAURI_INTERNALS__ = {
        transformCallback: (fn) => { callbacks.set(++callback, fn); return callback; },
        invoke: async (cmd, args) => {
          if (cmd === "core_request") return window.__deliveryCoreRequest(args.request);
          if (cmd === "plugin:event|listen") { listeners.set(++callback, args); return callback; }
          if (cmd === "web_preview" && orchestrate) {
            window.__nativePreviewOps.push(args);
            if (args.action === "open") window.__deliveryDispatch({id:args.id,phase:"ready",url:args.url},"web-preview-navigation");
            return;
          }
          if (cmd === "startup_snapshot") return null;
          if (cmd === "artifact_guard_ready") return window.__artifactGuardReady !== false;
          if (cmd === "sync_titlebar") { window.__nativeCaptionOps.push(args); return; }
          if (["reconnect", "plugin:event|unlisten"].includes(cmd)) return;
          throw new Error("未声明的宿主命令：" + cmd);
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    }, {orchestrate:runOrchestration || runVisualWorkspace || runDiscovery || runDiscoveryLive || runVisualLive && ["unified-answer-live", "workspace-online-live"].includes(process.env.YUNYI_VISUAL_CASE)});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    try {
      if (roles) {
        const [script, scenario, method] = rolesConfigurations[roles];
        const input = path.join(run, "input");
        const generated = spawnSync(python, ["-X", "utf8", path.join(__dirname, script), input], { encoding: "utf8" });
        assert.equal(generated.status, 0, generated.stderr || String(generated.error));
        const fixture = roles === "inspection" ? JSON.parse(generated.stdout) : undefined;
        const files = (roles === "finance" || roles === "rail" || roles === "ai-research" || roles === "city") ? generated.stdout.trim().split(/\r?\n/)
          : roles === "school" ? ["课程与资源.xlsx", "教师可用.csv", "教室停用.csv"].map(file => path.join(input, file)) : undefined;
        await require(scenario)[method](page, {
          fixture, files, calls, faultInjected: roles === "inspection", request: packet => core.request(packet),
          holdResponse,
          async restart({ crash = false } = {}) {
            const retiring = core;
            const stopped = crash ? retiring.crash() : retiring.close();
            await assert.rejects(retiring.request({ id: "shutdown-probe", method: "status" }), /已关闭/);
            await stopped;
            core = start("roles-core.py", data, forward, roles === "city" ? ["--slow-city"] : []);
            await core.ready;
            await page.reload();
          },
        });
      } else if (runSupplyReview) {
        await require("./supply-browser.cjs").supplyReview(page, { files: supplyFiles, request: packet => core.request(packet) });
      } else if (runCeoReview) {
        await require("../scenarios/ceo-review.cjs").ceoReview(page, {
          calls, data, events, holdResponse, request: packet => core.request(packet),
          async disconnect() {
            connected = false;
            await page.evaluate(() => window.__deliveryDispatch({}, "core-offline"));
          },
          reconnect() { connected = true; },
          waitForCheckpoint(question, text) {
            const probe = spawnSync(python, ["-c", [
              "import pathlib, sqlite3, sys, time",
              "d = pathlib.Path(sys.argv[1]).resolve(strict=True)",
              "assert d.parent.name.startswith('yunyi-delivery-')",
              "with sqlite3.connect(d / 'yunyi.sqlite3', timeout=8) as db:",
              "    for _ in range(180):",
              "        row = db.execute(\"SELECT json_extract(detail,'$.partial.body') FROM message WHERE id=?\", (int(sys.argv[2]),)).fetchone()",
              "        if row and row[0] and sys.argv[3] in row[0]: sys.exit(0)",
              "        time.sleep(.05)",
              "raise AssertionError('Partial reply was never checkpointed')",
            ].join("\n"), data, String(question), text], { encoding: "utf8", timeout: 14000 });
            assert.equal(probe.status, 0, probe.stderr || String(probe.error));
          },
          ageTimeline() {
            const seed = spawnSync(python, ["-c", [
              "import pathlib, sqlite3, sys",
              "d = pathlib.Path(sys.argv[1]).resolve(strict=True)",
              "assert d.parent.name.startswith('yunyi-delivery-')",
              "with sqlite3.connect(d / 'yunyi.sqlite3', timeout=8) as db:",
              "    db.execute(\"UPDATE message SET created=datetime('now','-7 days')\")",
            ].join("\n"), data], { encoding: "utf8" });
            assert.equal(seed.status, 0, seed.stderr || String(seed.error));
          },
          stageDocuments() {
            const seed = spawnSync(python, ["-X", "utf8", path.join(__dirname, "seed-ceo-documents.py"), data],
              { encoding: "utf8" });
            assert.equal(seed.status, 0, seed.stderr || String(seed.error));
            return JSON.parse(seed.stdout);
          },
          async restart({ crash = false } = {}) {
            if (crash) await core.crash();
            else await core.close();
            core = start("delivery-core.py", data, forward);
            await core.ready;
            await page.reload();
          },
        });
      } else if (runStartupScene) {
        await require("../scenarios/startup-scene.cjs").startupScene(page, { calls });
      } else if (runBusinessShell) {
        await require("../scenarios/business-shell.cjs").businessShell(page, { calls, data, holdResponse });
      } else if (runClipboard) {
        await require("../scenarios/clipboard.cjs").clipboard(page);
      } else if (runGlobalSurface || runWorkbench || runParallelChat || runReleaseReview) {
        const scenario = runWorkbench ? require("../scenarios/workbench.cjs").workbench
          : runReleaseReview ? require("../scenarios/release-review.cjs").releaseReview
          : runParallelChat ? require("../scenarios/parallel-chat.cjs").parallelChat
          : require("../scenarios/global-surface.cjs").globalSurface;
        await scenario(page, {
          calls, data, events,
          request: packet => core.request(packet),
          holdResponse,
          async disconnect() {
            connected = false;
            await page.evaluate(() => window.__deliveryDispatch({}, "core-offline"));
          },
          reconnect() { connected = true; },
          async restart({ crash = false, whileStopped } = {}) {
            if (crash) await core.crash();
            else await core.close();
            whileStopped?.();
            core = start("delivery-core.py", data, forward);
            await core.ready;
            await page.reload();
          },
        });
      } else if (runDiscoveryValue) {
        await require("../scenarios/discovery-value.cjs").discoveryValue(page, { data, events,
          request: packet => core.request(packet),
          async restart(whileStopped) {
            await core.close();
            whileStopped?.();
            core = start("delivery-core.py", data, forward);
            await core.ready;
            await page.reload();
          },
        });
      } else if (runDiscovery) {
        await require("../scenarios/discovery.cjs").discovery(page, {
          calls, data, events,
          request: (packet) => core.request(packet),
          async deliverDiscovery() {
            holdDiscovery = false;
            await page.evaluate(() => window.__deliveryDispatch({version: 1, kind: "event", name: "timeline", data: {}}));
          },
          async restart() {
            await core.close();
            core = start("delivery-core.py", data, forward);
            await core.ready;
            await page.reload();
          },
        });
      } else if (runFlowDesign) {
        await require("../scenarios/flow-design.cjs").flowDesign(page);
      } else if (runOpenUI) {
        await require("../scenarios/openui.cjs").openUI(page, { data, core });
      } else if (runVisualWorkspace) {
        await require("../scenarios/visual-workspace.cjs").visualWorkspace(page, data);
      } else if (runResearchHandoffLive) {
        await require("../scenarios/discovery-handoff-live.cjs").discoveryHandoffLive(page, {
          request: packet => core.request(packet), calls, evidence: process.env.YUNYI_VISUAL_EVIDENCE,
        });
      } else if (runDiscoveryLive) {
        await require("../scenarios/discovery-live.cjs").discoveryLive(page, {
          indicatorOnly: process.env.YUNYI_VISUAL_CASE === "discovery-indicator-live",
          request: packet => core.request(packet),
          evidence: process.env.YUNYI_VISUAL_EVIDENCE,
          state() {
            const result = spawnSync(python, ["-X", "utf8", path.join(__dirname, "visual-live-core.py"),
              "--data-dir", data, "--report-discovery"], { encoding: "utf8", timeout: 6000 });
            assert.equal(result.status, 0, "无法读取本次隔离验收的探索状态");
            return JSON.parse(result.stdout);
          },
        });
      } else if (runVisualLive) {
        await require("../scenarios/visual-live.cjs").visualLive(page, {
          evidence: process.env.YUNYI_VISUAL_EVIDENCE,
          workspaceRoot: run,
          verifyOnlineWorkspace() {
            const probe = spawnSync(python, ["-X", "utf8", path.join(__dirname, "visual-live-core.py"),
              "--data-dir", data, "--report-workspace-online"], {encoding:"utf8", timeout:10000});
            assert.equal(probe.status, 0, "真实联网读取不能验证");
            return JSON.parse(probe.stdout);
          },
          verifyWebRead(url, webOnly) {
            const result = spawnSync(python, [
              "-X", "utf8", path.join(__dirname, "visual-live-core.py"), "--data-dir", data,
              "--verify-web", url, ...(webOnly ? ["--no-workspace"] : []),
            ], { encoding: "utf8", timeout: 10000 });
            assert.equal(result.status, 0, "没有通过真实核心完成指定网页读取");
          },
          verifyWorkspaceRead(project, files = ["README.md"]) {
            const result = spawnSync(python, [
              "-X", "utf8", path.join(__dirname, "visual-live-core.py"), "--data-dir", data,
              "--verify-read", project, ...files.flatMap(file => ["--require-file", file]),
            ], { encoding: "utf8", timeout: 10000 });
            assert.equal(result.status, 0, "没有通过真实核心在目标项目读完指定原件");
          },
          timeout: visualTimeout,
          report() {
            const result = spawnSync(python, [
              "-X", "utf8", path.join(__dirname, "visual-live-core.py"), "--data-dir", data, "--report",
            ], { encoding: "utf8", timeout: 10000 });
            const lines = (result.stdout ?? "").trim().split(/\r?\n/);
            const state = lines.find((line) =>
              /^VISUAL_STATE (?:no_run|run=[a-z]+ web_calls=\d+ web_results=\d+ saved=\d+ inline=\d+ linked=\d+)$/.test(line));
            const counts = lines.find((line) => /^VISUAL_COMPONENTS panels=\d+$/.test(line));
            console.error(state ?? "VISUAL_STATE unavailable");
            if (counts) console.error(counts);
            const usage = lines.find(line => /^VISUAL_USAGE \{[0-9,":_a-z]*\}$/.test(line));
            if (usage) console.log(usage);
          },
        });
      } else if (runProgress) {
        await require("../scenarios/progress.cjs").progress(page, {holdResponse});
      } else if (soloGroup) {
        await require("../scenarios/solo-charts.cjs").runSoloCharts(page, data, soloGroup);
      } else if (pairGroup) {
        await require("./pair-harness.cjs").pairs(pairGroup, page, data);
      } else if (matrixGroup) {
        await require("./matrix-harness.cjs").matrix(matrixGroup, page, calls);
      } else if (runComposition) {
        await require("../scenarios/composition.cjs").composition(page);
      } else if (runExecutionScene) {
        await require("../scenarios/execution-scene.cjs").executionScene(page, {data, calls, holdResponse, restart: async ({withDiscovery=false}={}) => {
          await core.close();
          if (withDiscovery) {
            const item = {id:"change:abcdef0123456789abcdef01",kind:"change",title:"可核对的行业变化",reason:"这条更新提供一个可查证的新线索。",draft:"请深入研究这条行业变化。",evidence:"引用公开更新记录。",source:{label:"公开记录",url:"https://example.com/update"}};
            const seed = spawnSync(python, ["-c", [
              "import sqlite3,sys",
              "with sqlite3.connect(sys.argv[1]) as db:",
              `    db.execute("INSERT INTO settings VALUES ('discovery_inbox',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", (sys.argv[2],))`,
            ].join("\n"), path.join(data,"yunyi.sqlite3"), JSON.stringify({items:[item],batch:[item.id],vacancies:0})], {encoding:"utf8"});
            assert.equal(seed.status,0,seed.stderr);
          }
          core = start("delivery-core.py", data, forward);
          await core.ready;
          const reloadAt = Number(process.hrtime.bigint()/1000000n);
          await page.reload();
          return reloadAt;
        }});
      } else if (runIntentComposition) {
        await require("../scenarios/intent-composition.cjs").intentComposition(page, holdResponse);
      } else if (runOrchestration) {
        await require("../scenarios/surface-orchestration.cjs").verifyOrchestration(page, {calls,holdResponse,data});
      } else if (runWorkflowRecovery) {
        await require("../scenarios/workflow-recovery.cjs").workflowRecovery(page, {calls, holdResponse, request: packet => core.request(packet)});
      } else if (runIntentWorkspace) {
        await require("../scenarios/intent-workspace.cjs").intentWorkspace(page, holdResponse, calls);
      } else if (runScrollPerformance) {
        await require("../scenarios/reading-polish.cjs").scrollPerformance(page);
      } else if (runReadingPolish) {
        await require("../scenarios/reading-polish.cjs").readingPolish(page, calls);
      } else if (runBars) {
        await require("../scenarios/bars.cjs").bars(page);
      } else if (runCoordinateVisual) {
        await require("../scenarios/coordinate-visual.cjs").coordinateVisual(page);
      } else if (runStatistics) {
        await require("../scenarios/statistics.cjs").statistics(page);
      } else if (runApprovedDesign) {
        await require("../scenarios/approved-design.cjs").approvedDesign(page);
      } else if (runProgressive) {
        await require("../scenarios/progressive.cjs").progressive(page, {data, holdResponse});
      } else if (runAcp) {
        await require("../scenarios/acp-default.cjs").acpDefault(page);
      } else if (runSuggestions) {
        await require("../scenarios/suggestions.cjs").suggestions(page, { calls, data, events, python });
      } else {
        await delivery(page, {data});
        await core.close();
        core = start("delivery-core.py", data, forward);
        await core.ready;
        await page.reload();
        await delivery(page, {data}, {restarted: true});
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      if (!runVisualLive && errors.length) console.error("桌面页面错误：", errors);
      await page.screenshot({path: path.join(run, "failed.png")}).catch(() => {});
      throw error;
    }
    failed = false;
  } finally {
    await browser?.close();
    await core?.close();
    await provider?.close();
    server.close();
    if (!failed || runVisualLive) fs.rmSync(run, {recursive: true, force: true});
    else console.error("隔离失败证据：" + run);
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
