const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const [layer, scenario, ...options] = process.argv.slice(2);
const python = process.env.YUNYI_TEST_PYTHON || "python";
function run(binary, args) {
  const r = spawnSync(binary, args, { cwd: root, env: process.env, stdio: "inherit" });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (layer === "desktop") {
  if (process.platform !== "win32") throw Error("桌面验收需要 Windows / WebView2，请在非 Windows 环境使用 test:e2e:browser。");
  run(process.execPath, [path.join(__dirname, "verify-desktop-ui.cjs"), scenario ?? "delivery", ...options]);
} else if (layer === "browser") {
  const groups = {
    "ceo-review": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "ceo-review"]),
    "startup-scene": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "startup-scene"]),
    "coordinate-visual": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "coordinate-visual"]),
    "business-shell": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "business-shell"]),
    clipboard: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "clipboard"]),
    delivery: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs")]),
    resources: () => run(process.execPath, [path.join(__dirname, "scenarios/verify-resource-browser.cjs")]),
    workbench: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "workbench"]),
    "release-review": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "release-review"]),
    "workflow-recovery": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "workflow-recovery"]),
    "parallel-chat": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "parallel-chat"]),
    "supply-review": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "supply-review"]),
    "global-surface": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "global-surface"]),
    "acp-default": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "acp-default"]),
    "discovery-value": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "discovery-value"]),
    discovery: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "discovery"]),
    suggestions: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "suggestions"]),
    progress: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "progress"]),
    progressive: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "progressive"]),
    "approved-design": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "approved-design"]),
    "flow-design": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "flow-design"]),
    openui: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "openui"]),
    composition: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "composition"]),
    "surface-orchestration": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "surface-orchestration"]),
    "execution-scene": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "execution-scene"]),
    "visual-workspace": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "visual-workspace"]),
    "intent-composition": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "intent-composition"]),
    "intent-workspace": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "intent-workspace"]),
    "scroll-performance": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "scroll-performance"]),
    "reading-polish": () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "reading-polish"]),
    bars: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "bars"]),
    statistics: () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), "statistics"]),
  };
  for (const name of ["finance-review", "inspection-review", "school-review", "rail-review", "ai-research-review", "city-review"]) {
    groups[name] = () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), name]);
  }
  for (const name of ["matrix-data", "matrix-engineering", "matrix-interaction"]) {
    groups[name] = () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), name]);
  }
  if (/^solo-charts-(cartesian|distribution|engineering)$/.test(scenario ?? "")) {
    groups[scenario] = () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), scenario]);
  }
  if (/^pairs-(statistical|mixed|engineering)$/.test(scenario ?? "")) {
    groups[scenario] = () => run(process.execPath, [path.join(__dirname, "support/delivery-browser.cjs"), scenario]);
  }
  if (scenario && !Object.hasOwn(groups, scenario)) throw Error("可选浏览器场景：" + Object.keys(groups).join("、") + "、pairs-statistical、pairs-mixed、pairs-engineering");
  if (scenario) groups[scenario](); else for (const group of Object.values(groups)) group();
} else if (layer === "core") {
  if (process.platform !== "win32") throw Error("真实核心子进程套件需要 Windows；Chromium 桥接验证可在 Linux 运行。");
  run(python, ["-m", "pytest", "packages/core/tests/e2e", ...(scenario ? [scenario, ...options] : options)]);
} else {
  throw Error("用法：npm run test:e2e -- <core|browser|desktop> [场景]");
}
