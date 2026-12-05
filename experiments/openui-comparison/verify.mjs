import assert from "node:assert/strict";
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep, extname } from "node:path";
import { chromium } from "playwright-core";

const base = resolve("dist");
if (!existsSync(resolve(base, "index.html"))) throw Error("请先运行 npm run build");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const requested = new URL(req.url, "http://localhost").pathname;
  const path = resolve(base, "." + (requested === "/" ? "/index.html" : requested));
  if (!path.startsWith(base + sep) || !existsSync(path) || !statSync(path).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(res);
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;
const evidence = process.env.YUNYI_OPENUI_EVIDENCE;
const browser = await chromium.launch({ executablePath: process.env.YUNYI_TEST_CHROMIUM || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 950 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  // 验证对照、计算和交互在离线环境可用，不接模型、账户、第三方字体或 CDN。
  await context.route("**/*", route => route.request().url().startsWith(origin + "/")
    ? route.continue() : (external.push(route.request().url()), route.abort()));
  await page.goto(origin);
  const views = [["yunyi", "云仪现状"], ["default", "OpenUI 默认"], ["themed", "OpenUI · 云仪主题"]];
  const table = page.getByRole("table", { name: "关键年份" });
  const selection = page.locator(".sample-selection");
  const dataBox = page.locator(".sample-answer");
  const yearsControl = () => page.locator(".sample-control").getByRole("slider");
  const result = () => table.getByRole("row").last().textContent();
  async function show(mode, label) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.locator(`.sample-answer[data-view=${mode}]`).getByRole("table", { name: "关键年份" }).waitFor();
    await page.getByRole("img", {name: "期末资产变化（折线图）"}).waitFor();
    if (mode !== "yunyi") await page.locator(".sample-vendor-plot svg path[d]").first().waitFor();
  }
  async function capture(name) {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.mouse.move(1, 1);
    await page.evaluate(async () => { document.activeElement?.blur(); await document.fonts.ready; });
    await page.screenshot({ path: resolve(evidence, name + ".png"), fullPage: true, animations: "disabled" });
  }
  const snapshots = [];
  for (const [mode, label] of views) {
    await show(mode, label);
    snapshots.push(await result());
    await capture(mode + "-desktop");
  }
  assert.ok(snapshots.every(x => x === snapshots[0]), JSON.stringify(snapshots));
  // 固定假设独立核对 20 年终值，不读取页面计算函数。
  assert.match(snapshots[0], /20 年38\.7026\.5312\.16/);
  console.log("PASS 三版运行页面同一数据，20 年终值 38.70／26.53 万元");

  await yearsControl().focus();
  await yearsControl().press("ArrowRight");
  await table.getByText("21 年", { exact: true }).waitFor();
  assert.match(await result(), /21 年41\.4127\.8613\.55/);
  // 用官方滑杆执行真实指针操作，再回到可核对的 21 年。
  const thumb = await yearsControl().boundingBox();
  const sliderRegion = await page.locator(".sample-control").boundingBox();
  assert.ok(thumb && sliderRegion);
  const sx = thumb.x + thumb.width / 2, sy = thumb.y + thumb.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(Math.min(sx + sliderRegion.width * .22, sliderRegion.x + sliderRegion.width - 10), sy, { steps: 8 });
  await page.mouse.up();
  assert.notEqual(await yearsControl().getAttribute("aria-valuenow"), "21");
  await yearsControl().press("Home");
  for (let i = 0; i < 11; i++) await yearsControl().press("ArrowRight");
  await table.getByText("21 年", { exact: true }).waitFor();
  await table.getByRole("row").filter({ hasText: "10 年" }).press("Enter");
  assert.equal(await selection.getAttribute("data-selected"), "10");

  const probe = page.getByRole("img", { name: "期末资产变化（折线图）" });
  const overlay = probe.locator("svg").first();
  const chart = await overlay.boundingBox();
  assert.ok(chart && chart.width > 200);
  await page.mouse.move(chart.x + chart.width * .7, chart.y + chart.height * .4);
  await page.mouse.click(chart.x + chart.width * .7, chart.y + chart.height * .4);
  assert.notEqual(await selection.getAttribute("data-selected"), "10");
  const picked = await selection.getAttribute("data-selected");
  await show("yunyi", "云仪现状");
  assert.equal(await selection.getAttribute("data-selected"), picked);
  assert.match(await result(), /21 年/);
  await page.reload();
  assert.equal(await selection.getAttribute("data-selected"), picked);
  assert.match(await result(), /21 年/);
  await show("themed", "OpenUI · 云仪主题");
  assert.equal(await selection.getAttribute("data-selected"), picked);
  console.log("PASS 本地滑杆、点图和表格选中、切版本和刷新恢复；全程不调用模型");

  await page.getByRole("button", { name: "切换深色" }).click();
  assert.equal(await page.locator("html").getAttribute("data-appearance"), "dark");
  await capture("themed-dark");
  await page.setViewportSize({ width: 420, height: 860 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 420);
  await table.getByText("21 年", { exact: true }).waitFor();
  await page.getByRole("button", { name: "切换浅色" }).click();
  await capture("themed-narrow");
  const font = await dataBox.evaluate(element => getComputedStyle(element).fontFamily);
  assert.match(font, /Segoe UI/);
  console.log("PASS 深色、通用中文字体栈与 420px 窄窗无横向撑开");

  await page.goto(origin + "/?probe=missing");
  await page.getByText(/第 8 年的 7% 系列缺失/).waitFor();
  await page.waitForFunction(() => {
    const traces = [...document.querySelectorAll('.sample-vendor-plot svg path[class$="-line-chart-line"][d]')];
    return traces.length === 2 && traces.map(path => path.getAttribute("d").match(/M/g)?.length ?? 0)
      .sort().join(",") === "1,2";
  });
  console.log("PASS OpenUI 独立折线遇到真实 null 时出现两段，不跨缺口补零");
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
