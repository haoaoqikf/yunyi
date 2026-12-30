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
  const defaults = [
    "ceo-review", "startup-scene", "coordinate-visual", "business-shell", "clipboard",
    "delivery", "resources", "workbench", "release-review", "workflow-recovery",
    "parallel-chat", "supply-review", "global-surface", "acp-default", "discovery-value",
    "discovery", "suggestions", "progress", "progressive", "approved-design",
    "flow-design", "openui", "composition", "surface-orchestration", "execution-scene",
    "visual-workspace", "intent-composition", "intent-workspace", "scroll-performance", "reading-polish",
    "bars", "statistics", "finance-review", "inspection-review", "school-review",
    "rail-review", "ai-research-review", "city-review", "matrix-data", "matrix-engineering",
    "matrix-interaction",
  ];
  const extra = ["solo-charts-cartesian", "solo-charts-distribution", "solo-charts-engineering",
    "pairs-statistical", "pairs-mixed", "pairs-engineering"];
  const available = [...defaults, ...extra];
  if (scenario === "--list") {
    console.log(JSON.stringify({ defaults, extra }, null, 2));
  } else {
    if (scenario && !available.includes(scenario)) throw Error("可选浏览器场景：" + available.join("、"));
    for (const name of scenario ? [scenario] : defaults) {
      const args = name === "resources" ? ["scenarios/verify-resource-browser.cjs"]
        : ["support/delivery-browser.cjs", ...(name === "delivery" ? [] : [name])];
      run(process.execPath, [path.join(__dirname, args[0]), ...args.slice(1)]);
    }
  }
} else if (layer === "core") {
  if (process.platform !== "win32") throw Error("真实核心子进程套件需要 Windows；Chromium 桥接验证可在 Linux 运行。");
  run(python, ["-m", "pytest", "packages/core/tests/e2e", ...(scenario ? [scenario, ...options] : options)]);
} else {
  throw Error("用法：npm run test:e2e -- <core|browser|desktop> [场景]");
}
