/**
 * 桌面验收：任务总览、表格、文件卡随原问题呈现，模型生成的柱状图随回答呈现。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `tests/desktop/support/serve-fake-provider.py --tool views` 准备。文件卡读取工作目录内的
 * 文件元数据，属于受全局授权约束的本地文件能力，脚本会先完成一次授权。
 *
 * 用法：node tests/desktop/scenarios/verify-views.cjs [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { chromium } = require("playwright-core");

const out = process.argv[2] || process.env.TEMP;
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
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    throw new Error("缺少构建产物，请先运行 npm run build");
  }
  const port = process.env.YUNYI_E2E_PORT || "39333";
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30000);
  if (!process.env.YUNYI_E2E_INSTALLER) await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  await page.fill("textarea", "看看我关注的事项、统计、任务和文件");
  await page.waitForFunction(
    () => !document.querySelector('button[aria-label="发送"]').disabled,
    null,
    { timeout: 45000 },
  );
  await page.press("textarea", "Enter");

  // 文件卡需要本地文件能力；首次执行时先按全局授权关口完成授权。
  const grant = page.locator('section[aria-label="授权云仪使用全部功能"]');
  await grant.waitFor();
  await grant.getByRole("button", { name: "永久授权全部功能" }).click();

  const article = page
    .locator("article", { hasText: "看看我关注的事项、统计、任务和文件" })
    .first();
  const table = article.locator(".surface-table");
  const chart = page.getByRole("region", { name: "示例统计" });
  const tasks = article.locator(".surface-tasks");
  const file = article.locator(".surface-file");
  await table.waitFor();
  await chart.waitFor();
  await tasks.waitFor();
  await file.waitFor();
  await chart.getByRole("img", { name: /柱状图/ }).waitFor();

  check((await table.innerText()).includes("demo/repo#42"), "表格显示本地事项");
  check(
    /周二\s*·\s*3\s*项/.test(await chart.innerText()),
    "模型生成的柱状图显示分类与数值",
  );
  check(
    (await tasks.innerText()).includes("看看我关注的事项、统计、任务和文件"),
    "任务总览列出当前执行",
  );
  check((await file.innerText()).includes("说明.txt"), "文件卡显示文件名与路径");
  check((await file.locator("button").count()) === 0, "文件卡不提供打开或执行");
  await page.screenshot({ path: path.join(out, "yunyi-views.png") });
  shots.push(path.join(out, "yunyi-views.png"));
  const panel = page.getByRole("region", { name: "复利估算" });
  await panel.getByText("预计最终资产").waitFor();
  check(await panel.getByRole("slider", { name: /每月投入金额.*临时追加/ }).isVisible(),
    "长中文标签完整保留为滑块名称");
  const slider = panel.getByRole("slider", { name: "投资年限" });
  const metric = panel.locator('[data-tone="hero"] .panel-metric-value');
  const initial = await metric.innerText();
  await slider.focus();
  await slider.press("ArrowRight");
  check(await metric.innerText() !== initial, "键盘调整年限后重算读数");
  const details = panel.locator(".panel-readout");
  await panel.locator("[aria-label=图表选项]").click();
  await panel.locator(".panel-chart").page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
  check(await details.getByRole("row").count() === 22, "调整后图表有 21 个采样点");
  const readPoint = details.getByRole("button").first();
  await readPoint.focus();
  await readPoint.press("Enter");
  check(await panel.locator(".panel-chart .panel-selection").isVisible(), "键盘可选取面板图表数据点");
  await panel.locator("[aria-label=图表选项]").click();
  await panel.locator(".panel-chart").page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
  await panel.getByRole("button", { name: "重置参数" }).click();
  check(await metric.innerText() === initial, "重置后恢复默认读数");

  await page.locator("textarea").fill("给我用图表表示一下中国近20年来的人口数量变化。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const populationChart = page.getByRole("region", { name: "中国年末常住人口" });
  await populationChart.getByRole("img").waitFor();
  const notes = page.getByText("2020 年的年末数据经过第七次全国人口普查校准。", { exact: true });
  await notes.waitFor();
  const populationReply = populationChart.locator("xpath=ancestor::article");
  check(await populationReply.evaluate((element) => {
    const blocks = [...element.querySelectorAll(".body, .panel-inline")];
    return blocks.length === 3 && blocks[1].classList.contains("panel-inline");
  }), "人口趋势按结论、图表、统计口径的顺序呈现");
  const chartData = populationChart.locator(".panel-readout");
  await populationChart.locator("[aria-label=图表选项]").click();
  await populationChart.page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
  const years = chartData.getByRole("button");
  await years.first().focus();
  await years.first().press("Enter");
  check((await populationChart.locator(".panel-chart .panel-selection").innerText()).replaceAll(",", "").includes("131448"),
    "人口图可用键盘读取起始年份");
  await years.last().focus();
  await years.last().press("Enter");
  check((await populationChart.locator(".panel-chart .panel-selection").innerText()).replaceAll(",", "").includes("140489"),
    "人口图可用键盘读取最新年份");

  const hostPid = Number(process.env.YUNYI_E2E_HOST_PID);
  if (Number.isSafeInteger(hostPid) && hostPid > 0) {
    await page.locator("textarea").fill("验证中断后重试");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("第一次生成的片段。", { exact: true }).waitFor();
    const command = `$core = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${hostPid} AND Name='yunyi-core.exe'")
if ($core.Count -ne 1) { throw "找不到唯一的隔离核心进程" }
Stop-Process -Id $core[0].ProcessId -Force -ErrorAction Stop`;
    await promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", command], { windowsHide: true });
    const reconnect = page.getByRole("button", { name: "重新连接" });
    await reconnect.click();
    await page.getByText("本地核心已连接", { exact: true }).waitFor();
    check(await panel.getByText("预计最终资产").isVisible(), "核心重连后保留历史组合面板");
    const interrupted = page.locator('article[data-author="user"]', { hasText: "验证中断后重试" });
    await interrupted.getByRole("button", { name: "重试", exact: true }).click();
    const completed = page.getByText("重试后的完整回答。", { exact: true });
    await completed.waitFor();
    check(await completed.count() === 1, "原问题重试后只保留一条完整回答");
    check(await page.getByText("第一次生成的片段。", { exact: true }).count() === 0,
      "旧流式片段没有覆盖重试结果");
  }

  console.log(`SHOTS ${shots.join(";")}`);
  await browser.close();
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  // CDP 连接仍可能持有句柄，交由外层运行器清理测试宿主。
  process.exit(1);
});
