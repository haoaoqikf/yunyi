/**
 * 桌面验收：原消息中的图片、PDF、生成网页和视频在右侧资源面板打开。
 *
 * 前置：`tests/desktop/support/seed-resources.py` 已写入隔离数据，桌面应用以远程调试端口启动。
 * 用法：node tests/desktop/scenarios/verify-resources.cjs <数据目录> <输出目录>
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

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
  fs.mkdirSync(out, { recursive: true });
  const port = process.env.YUNYI_E2E_PORT || "39333";
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(45000);
  page.on("console", (message) => console.log("CONSOLE", message.type(), message.text()));
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  if (!process.env.YUNYI_E2E_INSTALLER) await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  await page.getByText("图片和 PDF 如下。").waitFor();

  const reply = page.locator("article", { hasText: "图片和 PDF 如下。" }).first();
  const image = reply.locator('button[title="打开sample.png"]');
  await image.waitFor();
  await image.click();
  const panel = page.locator('aside[aria-label="sample.png 资源面板"]');
  await panel.waitFor();
  const imageVisible = await panel.locator("img").evaluate(
    (node) => node.complete && node.naturalWidth > 0,
  );
  check(imageVisible, "图片在右侧面板完整显示");
  shots.push(path.join(out, "resource-image.png"));
  await page.screenshot({ path: shots.at(-1) });

  await panel.getByRole("button", { name: "关闭" }).click();
  await panel.waitFor({ state: "detached" });

  const pdf = reply.locator(".resource-chip", { hasText: "sample.pdf" });
  await pdf.click();
  const pdfPanel = page.locator('aside[aria-label="sample.pdf 资源面板"]');
  await pdfPanel.waitFor();
  await page.waitForFunction(
    () => document
      .querySelector('aside[aria-label="sample.pdf 资源面板"] .pdf-toolbar span')
      ?.textContent?.includes("1 / 1"),
    null,
    { timeout: 45000 },
  );
  const pageLabel = await pdfPanel.locator(".pdf-toolbar span").innerText();
  check(pageLabel.includes("1 / 1"), "PDF 页码与总页数显示");
  const pdfCanvas = pdfPanel.locator("canvas");
  const rendered = await pdfCanvas.evaluate((node) => {
    const context = node.getContext("2d");
    const pixels = context.getImageData(0, 0, node.width, node.height).data;
    return Array.from(pixels).some((value, index) => index % 4 !== 3 && value > 0);
  });
  check(rendered, "PDF 首页在本地渲染器中显示");
  shots.push(path.join(out, "resource-pdf.png"));
  await page.screenshot({ path: shots.at(-1) });
  await pdfPanel.getByRole("button", { name: "关闭" }).click();

  const web = page.locator(".resource-chip", { hasText: "calculator.html" }).first();
  await web.click();
  const webPanel = page.locator('aside[aria-label="calculator.html 资源面板"]');
  await webPanel.waitFor();
  const frame = webPanel.locator("iframe");
  await frame.waitFor();
  const calculator = frame.contentFrame();
  await calculator.getByText("复利计算器").waitFor();
  const sandbox = await frame.getAttribute("sandbox");
  check(sandbox === "allow-scripts", "生成网页在无同源权限的沙箱中运行");
  const initial = await calculator.locator("#result").innerText();
  check(initial.includes("46,610"), "生成网页的内联脚本执行并算出复利结果");
  await calculator.locator("#principal").fill("20000");
  await calculator.locator("#result").filter({ hasText: "93,219" }).waitFor();
  check(true, "生成网页内输入变化即时更新结果");
  await webPanel.getByText("查看源码").click();
  const source = await webPanel.locator("pre").innerText();
  check(source.includes("复利计算器"), "生成网页可切换查看源码");
  await webPanel.getByText("查看页面").click();
  await webPanel.getByRole("button", { name: "关闭" }).click();
  await webPanel.waitFor({ state: "detached" });
  await web.click();
  await webPanel.waitFor();
  const reopened = webPanel.locator("iframe").contentFrame();
  await reopened.locator("#principal").waitFor();
  await page.waitForTimeout(1000);
  const restored = await reopened.locator("#principal").inputValue();
  check(restored === "20000", "重新打开生成网页接续已调整的参数");
  shots.push(path.join(out, "resource-web.png"));
  await page.screenshot({ path: shots.at(-1) });
  await webPanel.getByRole("button", { name: "关闭" }).click();

  const videoChip = page.locator(".resource-chip", { hasText: "sample.mp4" }).first();
  if (await videoChip.count()) {
    await videoChip.click();
    const videoPanel = page.locator('aside[aria-label="sample.mp4 资源面板"]');
    await videoPanel.waitFor();
    const video = videoPanel.locator("video");
    await page.waitForFunction(
      () => {
        const node = document.querySelector('aside[aria-label="sample.mp4 资源面板"] video');
        return node && node.readyState >= 1 && node.duration > 0;
      },
      null,
      { timeout: 45000 },
    );
    check(true, "视频在右侧面板可加载并播放");
    shots.push(path.join(out, "resource-video.png"));
    await page.screenshot({ path: shots.at(-1) });
    await videoPanel.getByRole("button", { name: "关闭" }).click();
  }

  if (process.env.YUNYI_E2E_LIVE_WEB === "1") {
    const explanation = page.getByRole("link", { name: "项目说明页" });
    await page.locator(".composer textarea").fill("预览期间保留的草稿");
    await explanation.click();
    const external = page.getByRole("complementary", { name: "网页预览" });
    await external.locator('[data-web-state="ready"]').waitFor();
    check(await external.getByText("example.com", {exact:true}).isVisible(),
      "真实 WebView2 完成外部文档导航");
    check(await external.locator("iframe").count() === 0, "外部网站没有载入应用 iframe");
    const expand = external.getByRole("button", {name:"全宽预览"});
    if (await expand.count()) {
      await expand.click();
      await external.getByRole("button", {name:"恢复分栏"}).click();
      check(await external.locator('[data-web-state="ready"]').count() === 1,
        "切换分栏未重启原生网页");
    }
    await external.getByRole("button", {name:"关闭"}).click();
    await external.waitFor({state:"detached"});
    await page.waitForFunction(() => document.activeElement?.textContent === "项目说明页");
    check(await page.locator(".composer textarea").inputValue() === "预览期间保留的草稿",
      "关闭原生网页返回来源链接并保留对话草稿");
  }

  fs.writeFileSync(
    path.join(out, "resources.json"),
    JSON.stringify({ shots, sandbox }, null, 2),
  );
  browser.close();
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
});
