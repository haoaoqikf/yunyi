const { businessShot } = require("../support/business-evidence.cjs");
/**
 * Browser/Core acceptance test: actual production React assets + Chromium +
 * real Python JSON-lines service and SQLite. Only the Tauri transport is replaced.
 * npm run build; YUNYI_TEST_PYTHON=... node tests/desktop/scenarios/verify-resource-browser.cjs
 * Optionally set YUNYI_TEST_CHROMIUM to an installed Chromium executable.
 */
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "../../..");
const dist = path.resolve(process.env.YUNYI_E2E_DIST || path.join(root, "apps", "desktop", "dist"));
const python = process.env.YUNYI_TEST_PYTHON || "python";
const types = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8", ".woff2": "font/woff2" };
const { app: { security: { csp } } } = require(path.join(root, "apps/desktop/src-tauri/tauri.conf.json"));

function startCore(data) {
  const process = spawn(python, [path.join(__dirname, "../support", "serve-resource-browser.py"), "--data-dir", data]);
  const calls = [];
  const pending = new Map();
  const lines = readline.createInterface({ input: process.stdout });
  // 等待核心初始化完成，避免把进程启动时间计入首个业务请求的超时。
  const { promise: ready, resolve: started, reject: failed } = Promise.withResolvers();
  const startup = setTimeout(() => failed(new Error("资源验收核心启动超时")), 45000);
  process.once("error", error => { clearTimeout(startup); failed(error); });
  process.stderr.on("data", (data) => console.error(data.toString()));
  lines.on("line", (line) => {
    const packet = JSON.parse(line);
    if (packet.kind === "event" && packet.name === "ready") {
      clearTimeout(startup);
      started();
      return;
    }
    const request = pending.get(packet.id);
    if (packet.kind === "response" && request) {
      pending.delete(packet.id);
      clearTimeout(request.timer);
      request.resolve(packet);
    }
  });
  process.on("exit", () => {
    clearTimeout(startup);
    failed(new Error("资源验收核心在就绪前退出"));
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error("Python 核心已退出"));
    }
  });
  return {
    calls, ready,
    request(request) {
      calls.push(request);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(request.id);
          reject(new Error("核心请求超时：" + request.method));
        }, 12000);
        pending.set(request.id, { resolve, reject, timer });
        process.stdin.write(JSON.stringify(request) + "\n");
      });
    },
    async close() {
      if (process.exitCode !== null) return;
      process.stdin.end();
      const kill = setTimeout(() => process.kill(), 5000);
      try { await new Promise((resolve) => process.once("exit", resolve)); }
      finally { clearTimeout(kill); }
    },
  };
}

async function main(fixture = "") {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "yunyi-resource-e2e-"));
  const seed = JSON.parse(execFileSync(python, [path.join(__dirname, "../support", "seed-resource-browser.py"),
    data, ...(fixture ? [fixture] : [])], { encoding: "utf8" }));
  let core = startCore(data);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(dist, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end(); return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Content-Security-Policy": csp });
    fs.createReadStream(file).pipe(res);
  });
  let browser;
  let passes = 0;
  function pass(label) { console.log("PASS", ++passes, label); }
  try {
    await core.ready;
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({
      executablePath: process.env.YUNYI_TEST_CHROMIUM || undefined,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.setDefaultTimeout(16000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    let pendingPdf;
    let olderHistoryRequests = 0;
    let pendingHistoryPage;
    let pendingCitation;
    let tableReads = 0;
    await page.exposeBinding("__yunyiTestRequest", async ({ frame }, request) => {
      if (frame !== page.mainFrame()) throw new Error("only the application may use the bridge");
      const result = await core.request(request);
      if (request.method === "resource.get" && request.params.id === seed.tableDownload && ++tableReads === 1) return {
        kind: result.kind, version: result.version, id: result.id, error: "原表暂时不可读取。",
      };
      if (seed.historyPagination && request.method === "history.search" && request.params.before &&
          [2, 4].includes(++olderHistoryRequests)) return {
        kind: result.kind, version: result.version, id: result.id, error: "历史分页暂时不可用。",
      };
      if (pendingHistoryPage && request.method === "history.search" && request.params.before) {
        const gate = pendingHistoryPage;
        pendingHistoryPage = null;
        gate.read();
        await gate.release;
      }
      if (pendingCitation && request.method === "resource.get" && request.params.id === seed.citation) {
        const gate = pendingCitation;
        pendingCitation = null;
        gate.read();
        await gate.release;
      }
      if (pendingPdf && request.method === "resource.get" && request.params.id === seed.broken_pdf) {
        const gate = pendingPdf;
        pendingPdf = null;
        gate.read();
        await gate.release;
      }
      return result;
    });
    await page.addInitScript(() => {
      if (window !== window.top) return;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...args) {
        if (window.__yunyiFailPdfPage === message?.data?.pageIndex + 1 && message.action === "GetPage") {
          window.__yunyiFailPdfPage = null;
          queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: {
            callback: 2, callbackId: message.callbackId, sourceName:message.targetName,
            targetName:message.sourceName, reason:{ name:"Error", message:"Fixture page could not render" },
          } })));
          return;
        }
        if (window.__yunyiHoldPdfPage === message?.data?.pageIndex + 1 && message.action === "GetPage") {
          window.__yunyiHoldPdfPage = null;
          window.__yunyiReleasePdfPage = () => {
            window.__yunyiReleasePdfPage = null;
            post.call(this, message, ...args);
          };
          return;
        }
        return post.call(this, message, ...args);
      };
      let callback = 0;
      const callbacks = new Map();
      const events = new Map();
      window.__webSteps = [];
      window.__webEvent = payload => {
        const handler = events.get("web-preview-navigation");
        callbacks.get(handler)?.({ payload });
      };
      window.__TAURI_INTERNALS__ = {
        transformCallback: handler => { callbacks.set(++callback, handler); return callback; },
        invoke: async (command, args) => {
          if (command === "core_request") return window.__yunyiTestRequest(args.request);
          if (command === "plugin:event|listen") { events.set(args.event, args.handler); return ++callback; }
          if (command === "web_preview") {
            window.__webSteps.push(args);
            if (window.__webUnavailable && ["open", "layout"].includes(args.action))
              throw new Error("此执行环境没有 WebView2");
            if (args.action === "open") {
              window.__webEvent({ id: args.id, phase: "loading", url: args.url });
            }
            if (args.action === "retry" && window.__holdNextWebRetry) {
              window.__holdNextWebRetry = false;
              await new Promise(resolve => { window.__releaseWebRetry = resolve; });
            }
            if (args.action === "retry" && window.__rejectNextWebRetry) {
              window.__rejectNextWebRetry = false;
              throw new Error("预览重试未被接收");
            }
            return;
          }
          if (command === "startup_snapshot") return null;
          if (["reconnect", "sync_titlebar", "plugin:event|unlisten"].includes(command)) return;
          throw new Error("unexpected desktop command: " + command);
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    });
    const url = `http://127.0.0.1:${server.address().port}/`;
    await page.goto(url);
    if (seed.historyPagination) {
      await page.setViewportSize({ width: 690, height: 800 });
      await page.getByText("本地核心已连接", { exact: true }).waitFor({ state: "attached" });
      const input = page.getByRole("textbox", { name: "消息" });
      await input.fill("打开历史");
      await input.press("Enter");
      const history = page.getByRole("region", { name: "历史记录" });
      await history.getByRole("searchbox", { name: "搜索历史" }).fill("分页验收");
      const row = (n) => history.getByText(`分页验收记录 ${n}`, { exact: true });
      const older = history.getByRole("button", { name: "加载更早的记录" });
      await row(52).waitFor();
      const entries = history.locator("button[data-history-entry]");
      const previouslyShown = await entries.count();
      await older.focus();
      await older.press("Enter");
      await row("05").waitFor();
      assert(await entries.nth(previouslyShown).evaluate(el => el === document.activeElement),
        "键盘加载下一页，焦点应该进入首条新增历史记录");
      const retained = await row("05").elementHandle();
      await older.click();
      await history.getByRole("alert").getByText("历史分页暂时不可用。").waitFor();
      const searches = () => core.calls.filter(call => call.method === "history.search");
      const failed = searches().at(-1);
      assert.ok(failed.params.before);
      const beforeRetry = searches().length;
      await history.getByRole("button", { name: "重试" }).click();
      // Wait for retry completion without depending on which page the old UI chose.
      await history.locator('[aria-busy="false"]').waitFor();
      assert.equal(searches().length, beforeRetry + 1);
      assert.deepEqual(searches().at(-1).params, failed.params, "重试必须保留同一查询和同一游标");
      assert.equal(await retained.evaluate(node => node.isConnected), true, "保留此前已经加载的记录");
      await row("01").waitFor();
      assert.equal(await history.getByText(/^分页验收记录 \d{2}$/).count(), 52);
      assert.equal(await older.count(), 0);

      const search = history.getByRole("searchbox", { name: "搜索历史" });
      const draft = "看完旧记录后继续修改这份草稿";
      await input.fill(draft);
      async function verifyDetailReturn(trigger, expectedQuery, count) {
        const previousRequests = searches().length;
        await trigger.focus();
        await trigger.press("Enter");
        const back = history.getByRole("button", {name:"返回列表",exact:true});
        await back.waitFor();
        await history.locator(".history-answer").filter({hasText:"分页验收正文。"}).waitFor();
        const shown = await history.locator(".history-answer").innerText();
        assert.doesNotMatch(shown,/yunyi-report|"figures":/,"历史预览不能展示内部排版协议");
        assert.match(shown,/实际结论保留。/);
        assert.match(shown,/原说明保留。/);
        assert.match(shown,/<!-- yunyi-figures: 此行是代码示例 -->/);
        assert(await back.evaluate(el=>el===document.activeElement), "进入详情应着陆在返回按钮");
        await page.keyboard.press("Enter");
        await trigger.waitFor();
        assert(await trigger.evaluate(el=>el===document.activeElement),
          "返回历史列表应聚焦刚打开的条目，不能退回搜索框");
        assert(await trigger.evaluate(el=>{
          const viewport=el.closest(".workspace-history").getBoundingClientRect();
          const box=el.getBoundingClientRect();
          return box.bottom > viewport.top && box.top < viewport.bottom;
        }), "回到长列表后，原条目仍在阅读视口内");
        assert.equal(await search.inputValue(), expectedQuery);
        assert.equal(await history.getByText(/^分页验收记录 \d{2}$/).count(),count);
        assert.equal(searches().length,previousRequests,"详情返回应保留已加载列表，不重新搜索");
        assert.equal(await input.inputValue(),draft, "浏览历史不改写当前指令草稿");
      }
      await verifyDetailReturn(history.getByRole("button",{name:/分页验收记录 01/}),"分页验收",52);

      // A fresh query must never inherit the old query's retry cursor.
      await search.fill("记录");
      await row(52).waitFor();
      await older.click();
      await history.getByRole("alert").waitFor();
      await search.fill("分页验收记录 01");
      assert.equal(await history.getByRole("alert").count(), 0);
      assert.equal(await history.getByRole("button", { name: "重试" }).count(), 0);
      await row("01").waitFor();
      assert.deepEqual(searches().at(-1).params, { query: "分页验收记录 01" });
      assert.equal(await history.getByText(/^分页验收记录 \d{2}$/).count(), 1);
      await verifyDetailReturn(history.getByRole("button",{name:"查看详情：分页验收记录 01",exact:true}),"分页验收记录 01",1);
      await search.fill("分页验收");
      await row(52).waitFor();
      let releasePage;
      const release = new Promise(resolve => { releasePage = resolve; });
      const reading = new Promise(read => { pendingHistoryPage = {read, release}; });
      const requestCount = searches().length;
      try {
        await older.focus();
        await older.press("Enter");
        await reading;
        assert.equal(await older.getAttribute("aria-disabled"), "true");
        await page.keyboard.press("Enter");
        assert.equal(searches().length, requestCount + 1, "等待分页时，重复按键不可发起重复请求");
        await search.focus();
      } finally { releasePage(); }
      await row("05").waitFor();
      assert(await search.evaluate(el => el === document.activeElement), "迟到的分页不能夺走用户主动移走的焦点");

      assert.deepEqual(pageErrors, []);
      pass("窄窗历史分页保留 52 条和重试游标；键盘进入新增条目，等待时保护用户焦点");
      return;
    }
    const transcript = async () => {
      await page.getByText("本地核心已连接", { exact: true }).waitFor({ state: "attached", timeout: 24000 });
      const input = page.getByRole("textbox", { name: "消息" });
      await input.fill("查看连续对话");
      await input.press("Enter");
      await page.getByRole("region", { name: "连续对话" }).waitFor();
    };
    await transcript();
    const editor = page.locator(".composer textarea");
    const mode = () => page.locator("[data-content-mode]").getAttribute("data-content-mode");
    const chip = (name) => page.getByRole("button", { name, exact: false });
    const panel = (name) => page.getByRole("complementary", { name: name + " 资源面板", exact: true });
    if (seed.tableDownload) {
      await chip("营收明细.csv").click();
      const reader = panel("营收明细.csv").getByRole("region", { name: "只读表格" });
      const row = reader.getByRole("row").filter({ hasText: "上海" });
      await row.waitFor();
      const rowNode = await row.elementHandle();
      const prepare = reader.getByRole("button", { name: "下载原表" });
      await prepare.focus();
      await prepare.press("Enter");
      await reader.getByRole("status").getByText("原表暂时不可读取。").waitFor();
      const retry = reader.getByRole("button", { name: "重试下载" });
      assert.equal(await retry.count(), 1, "原表读取失败后须在同一预览提供重试");
      await page.keyboard.press("Tab");
      assert.equal(await retry.evaluate(button => document.activeElement === button), true);
      await retry.press("Enter");
      const save = reader.getByRole("link", { name: "保存原表" });
      await save.waitFor();
      await page.keyboard.press("Tab");
      assert.equal(await save.evaluate(link => document.activeElement === link), true);
      const download = page.waitForEvent("download");
      await save.press("Enter");
      const file = await download;
      assert.equal(file.suggestedFilename(), "营收明细.csv");
      assert.deepEqual(fs.readFileSync(await file.path()), Buffer.from(seed.tableContent));
      assert.equal(await rowNode.evaluate(node => node.isConnected), true, "重试不重建已打开的表格");
      assert.equal(core.calls.filter(call => call.method === "resource.get" &&
        call.params.id === seed.tableDownload).length, 2);
      assert.equal(core.calls.filter(call => call.method === "resource.preview_table" &&
        call.params.id === seed.tableDownload).length, 1);
      assert.deepEqual(pageErrors, []);
      pass("只读表格原表下载失败可用键盘就地重试，表格与原始字节完整");
      return;
    }
    const close = async (pane) => {
      await pane.getByRole("button", { name: "收起", exact: true }).click();
      await pane.waitFor({ state: "hidden" });
    };
    const pixels = (color) => page.waitForFunction(({ name, color }) => {
      const canvas = document.querySelector(`aside:not([hidden]) canvas[aria-label="${name}"]`);
      if (!canvas) return false;
      const [r,g,b,a] = canvas.getContext("2d").getImageData(canvas.width/2, canvas.height/2, 1, 1).data;
      const expected = {red:[255,0,0], blue:[0,0,255], green:[0,255,0]}[color];
      return a === 255 && [r,g,b].every((channel, index) => Math.abs(channel - expected[index]) < 10);
    }, { name: "three-pages.pdf", color });

    if (seed.gallery) {
      const thumbnails = page.locator('button[data-preview-trigger] img[alt^="图库 "]');
      await page.waitForFunction(() => {
        const buttons = document.querySelectorAll('button[data-preview-trigger]');
        return buttons.length >= 10 && [...buttons].slice(0, 10)
          .every(button => !button.textContent.includes("正在加载图片") &&
            (!button.querySelector("img") || button.querySelector("img").complete));
      });
      assert.equal(await thumbnails.count(), 10, "同一回答中的十张图片均应可预览");
      const first = page.getByRole("img", { name: "图库 1", exact: true });
      const url = await first.getAttribute("src");
      await first.click();
      const preview = panel("gallery-1.png");
      await preview.getByRole("img").waitFor();
      assert.equal(await preview.getByRole("img").getAttribute("src"), url);
      const decoded = await preview.getByRole("img").evaluate(img => img.decode().then(() => img.naturalWidth));
      assert.equal(decoded, 13);
      await close(preview);
      assert.equal(await first.getAttribute("src"), url);
      assert.equal(core.calls.filter(call => call.method === "resource.get" &&
        call.params.id === seed.gallery[0]).length, 1);
      assert.deepEqual(pageErrors, []);
      pass("十张图同时展示，第一张仍能原位放大和收起，无坏链接或重复读取");
      return;
    }

    const inline = page.getByRole("img", { name: "正文图片" });
    await inline.waitFor();
    await page.waitForFunction(() => Array.from(document.images).some((img) => img.alt === "正文图片" && img.naturalWidth === 96));
    const inlineButton = page.getByRole("button", { name: "正文图片" });
    const originalUrl = await inline.getAttribute("src");
    if (process.env.YUNYI_BUSINESS_EVIDENCE) await inline.scrollIntoViewIfNeeded();
    await businessShot(page, "R01", "inline");
    await inlineButton.click();
    const image = panel("sample.png");
    await image.getByRole("img").waitFor();
    assert.equal(await image.getByRole("img").getAttribute("src"), originalUrl);
    assert.equal(await inline.count(),0,"原位替换为轻入口，不重复画图");
    assert.equal(core.calls.filter((r) => r.method === "resource.get" && r.params.id === seed.image).length, 1);
    const shownImage = image.getByRole("img");
    await page.waitForFunction(el=>el.complete && el.naturalWidth===96, await shownImage.elementHandle());
    const imageSize = () => shownImage.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return [box.width,box.height];
    });
    const fitted = await imageSize();
    const zoomIn = image.getByRole("button", { name: "放大图片" });
    await zoomIn.press("Enter");
    const imageZoom = image.getByRole("button", { name: "还原图片大小" });
    await imageZoom.waitFor();
    const enlarged = await imageSize();
    assert(enlarged[0] >= fitted[0] * 1.95,"原本已完整显示的小图也必须实际变大");
    assert(Math.abs(enlarged[0]/enlarged[1]-fitted[0]/fitted[1])<0.02,"放大保留原宽高比");
    await imageZoom.press("Enter");
    await zoomIn.waitFor();
    assert.deepEqual(await imageSize(),fitted,"缩回恢复原适配尺寸");
    await zoomIn.press("Enter");
    await imageZoom.waitFor();
    assert.equal(await mode(), "expanded");
    assert.equal(await page.getByRole("separator").count(), 0);
    assert.equal(await page.getByRole("region", {name:"连续对话"}).count(), 0);
    await businessShot(page, "R01", "zoomed");
    await close(image);
    const scrollBefore = await page.locator(".thread").evaluate(el => el.scrollTop);
    await inlineButton.click();
    await imageZoom.waitFor();
    assert.deepEqual(await imageSize(),enlarged,"收起并重开保留同样的实际缩放尺寸");
    assert.equal(core.calls.filter((r) => r.method === "resource.get" && r.params.id === seed.image).length,1);
    await editor.fill("保留这段验收草稿");
    await page.keyboard.press("Escape");
    await image.waitFor({ state: "hidden" });
    assert.equal(await editor.inputValue(), "保留这段验收草稿");
    assert.ok(Math.abs(await page.locator(".thread").evaluate((el) => el.scrollTop) - scrollBefore) <= 1);
    assert.equal(await inlineButton.evaluate((el) => document.activeElement === el), true);
    pass("图片从单一入口放大，收起后保留缩放状态、草稿、焦点和阅读位置");
    await page.getByRole("button",{name:"宽幅验收图",exact:true}).click();
    const wideImage=panel("wide-picture.png");
    const wideGraphic=wideImage.getByRole("img");
    await page.waitForFunction(el=>el.complete&&el.naturalWidth===1800,await wideGraphic.elementHandle());
    const fitLarge=await wideGraphic.evaluate(el=>el.getBoundingClientRect().width);
    assert(fitLarge<1800,"窗口内大图起初按可用宽度适配");
    await wideImage.getByRole("button",{name:"放大图片",exact:true}).press("Enter");
    const native=await wideGraphic.evaluate(el=>{
      const box=el.getBoundingClientRect(); return [box.width,box.height];
    });
    assert.deepEqual(native,[1800,600],"大图放大仍在原始像素和比例查看");
    const wideScroller=wideImage.locator(".resource-body");
    assert(await wideScroller.evaluate(el=>el.scrollWidth>el.clientWidth));
    assert(await wideScroller.evaluate(el=>{el.scrollLeft=150;return el.scrollLeft>0;}));
    await close(wideImage);


    await page.setViewportSize({ width: 680, height: 780 });
    await inlineButton.click();
    await image.getByRole("img").waitFor();
    await businessShot(page, "R01", "narrow-panel");
    await close(image);
    await editor.waitFor();
    assert.equal(await editor.inputValue(), "保留这段验收草稿");
    await page.setViewportSize({ width: 1400, height: 900 });
    pass("窄窗口从图片卡打开并返回原对话");

    await page.getByTitle("打开temporarily-missing.png").click();
    const missing = panel("temporarily-missing.png");
    await missing.getByRole("button", { name: "重试" }).waitFor();
    await businessShot(page, "R01", "missing-retry");
    const missingReads = () => core.calls.filter(({ method, params }) =>
      method === "resource.get" && params.id === seed.missing).length;
    const readsBeforeRecovery = missingReads();
    const chatCalls = () => core.calls.filter(({ method }) => method === "chat.send").length;
    const beforeRecovery = chatCalls();
    const file = path.join(data, "resources", seed.missing, "1.bin");
    fs.renameSync(file.replace(/\.bin$/, ".saved"), file);
    const retryImage = missing.getByRole("button", { name: "重试" });
    await retryImage.focus();
    await retryImage.press("Enter");
    await page.waitForFunction(() => document.querySelector('aside:not([hidden]) img[alt="temporarily-missing.png"]')?.naturalWidth === 12);
    const recoveryRegion = missing.getByRole("region", { name: "资源预览内容" });
    assert.equal(await recoveryRegion.evaluate(el => el === document.activeElement), true,
      "键盘重试后焦点不能丢回文档根部");
    await page.keyboard.press("Tab");
    assert.equal(await missing.getByRole("button", { name: "放大图片" }).evaluate(el => el === document.activeElement), true);
    await close(missing);
    const recovered = page.getByTitle("打开temporarily-missing.png");
    await page.waitForFunction((el) => el?.querySelector("img")?.naturalWidth === 12, await recovered.elementHandle(), { timeout: 3500 });
    assert.equal(await recovered.getByText("无法读取图片", { exact: true }).count(), 0);
    assert.equal(missingReads(), readsBeforeRecovery + 1, "同版本只读取一次来恢复两个视图");
    assert.equal(chatCalls(), beforeRecovery);
    assert.equal(await editor.inputValue(), "保留这段验收草稿");
    if (process.env.YUNYI_BUSINESS_EVIDENCE) await recovered.scrollIntoViewIfNeeded();
    await businessShot(page, "R01", "inline-recovered-after-retry");
    pass("图片恢复后从侧栏重试，原对话缩略图同步恢复");

    await chip("note.md").click();
    const document = panel("note.md");
    await document.getByRole("button", { name: "重试" }).waitFor();
    const docFile = path.join(data, "resources", seed.document, "1.bin");
    const originalDocument = fs.readFileSync(docFile.replace(/\.bin$/, ".saved"));
    const truncatedDocument = originalDocument.subarray(0, originalDocument.indexOf("\n"));
    fs.writeFileSync(docFile, truncatedDocument);
    const readCalls = () => core.calls.filter(call => call.method === "resource.get" &&
      call.params.id === seed.document).length;
    const beforeRetry = readCalls();
    await document.getByRole("button", { name: "重试" }).click();
    await page.waitForFunction(() => document.querySelector("aside:not([hidden])")?.textContent
      ?.includes("资源文件不完整"));
    assert.ok(readCalls() > beforeRetry, "重试走实际核心资源读取");
    assert.equal(await document.getByRole("link", { name: "下载文件" }).count(), 0);
    assert.equal(await document.getByRole("heading", { name: "验收文档" }).count(), 0);
    fs.writeFileSync(docFile, originalDocument);
    await document.getByRole("button", { name: "重试" }).click();
    await document.getByRole("heading", { name: "验收文档" }).waitFor();
    await document.getByText("完整正文。", { exact: true }).waitFor();
    const documentDownload = page.waitForEvent("download");
    await document.getByRole("link", { name: "下载文件" }).click();
    const savedDocument = await documentDownload;
    assert.equal(savedDocument.suggestedFilename(), "note.md");
    assert.deepEqual(fs.readFileSync(await savedDocument.path()), originalDocument);
    await businessShot(page, "R03", "markdown-restored");
    await close(document);
    pass("Markdown 拒绝残缺预览和下载，恢复后可下载逐字节一致的原文件");

    await page.setViewportSize({ width: 680, height: 780 });
    await chip("three-pages.pdf").click();
    const pdf = panel("three-pages.pdf");
    assert.equal(await mode(), "expanded");
    assert.equal(await page.getByRole("separator").count(), 0);
    assert(await editor.isVisible(), "窄窗文档预览仍保留意图输入");
    await pdf.getByText("1 / 3").waitFor().catch(async error => { console.error(await pdf.innerText(), pageErrors); throw error; });
    await pdf.getByText("100%", {exact: true}).waitFor();
    await pixels("red");
    assert.equal(await pdf.getByRole("button", { name: "上一页" }).isDisabled(), true);
    await page.setViewportSize({ width: 680, height: 460 });
    for (let i = 0; i < 8; i++) await pdf.getByRole("button", { name: "放大", exact: true }).click();
    await pdf.getByText("300%", {exact: true}).waitFor();
    const pdfScroller = pdf.locator(".pdf-canvas");
    await page.waitForFunction(el => el.scrollHeight - el.clientHeight > 100, await pdfScroller.elementHandle());
    const pdfCanvas = pdf.locator("canvas");
    await page.waitForFunction(el => el.style.width === "900px", await pdfCanvas.elementHandle());
    const oldScroll = await pdfScroller.evaluate(el => { el.scrollTop = 90; return el.scrollTop; });
    assert.equal(oldScroll, 90, "验收需要先读到当前页下方");
    await pdf.getByRole("button", { name: "缩小", exact: true }).click();
    await page.waitForFunction(el => el.style.width === "825px", await pdfCanvas.elementHandle());
    assert.equal(await pdfScroller.evaluate(el => el.scrollTop), oldScroll, "同页缩放仍停留在当前阅读位置");
    await close(pdf);
    await chip("three-pages.pdf").click();
    await pdf.getByText("1 / 3", {exact: true}).waitFor();
    assert.equal(await pdfScroller.evaluate(el => el.scrollTop), oldScroll, "收起再打开同页保留阅读位置");
    await page.evaluate(() => { window.__yunyiHoldPdfPage = 2; });
    await pdf.getByRole("button", { name: "下一页" }).click();
    await page.waitForFunction(() => typeof window.__yunyiReleasePdfPage === "function");
    try {
      assert.equal(await pdfCanvas.isVisible(), false, "第 2 页准备时不能继续展示第 1 页的内容");
      assert.equal(await pdf.getByRole("status").filter({ hasText: "正在加载第 2 页…" }).count(), 1);
      assert.equal(await pdf.getByText("2 / 3", { exact: true }).count(), 0, "完成绘制后才显示页码");
    } finally {
      await page.evaluate(() => window.__yunyiReleasePdfPage?.());
    }
    await pdf.getByText("2 / 3").waitFor();
    await pixels("blue");
    assert.equal(await pdfScroller.evaluate(el => el.scrollTop), 0, "翻到第 2 页要从页首开始读");
    for (let i = 0; i < 7; i++) await pdf.getByRole("button", { name: "缩小", exact: true }).click();
    await pdf.getByText("100%", {exact: true}).waitFor();
    await page.waitForFunction(el => el.style.width === "300px", await pdfCanvas.elementHandle());
    const normalWidth = await pdfCanvas.evaluate(el => el.width);
    await page.setViewportSize({ width: 680, height: 780 });
    await page.evaluate(() => { window.__yunyiFailPdfPage = 3; });
    await pdf.getByRole("button", { name: "下一页" }).click();
    await pdf.getByText(/第 3 页无法显示/).waitFor();
    assert.equal(await pdf.getByRole("button", { name: "上一页" }).isEnabled(), true);
    await pdf.getByRole("link", { name: "下载 PDF" }).waitFor();
    await businessShot(page, "R04", "page-error-recovery");
    await pdf.getByRole("button", { name: "重试本页" }).click();
    await pdf.getByText("3 / 3").waitFor();
    await pixels("green");
    assert.equal(await pdf.getByRole("button", { name: "下一页" }).isDisabled(), true);
    await pdf.getByRole("button", { name: "放大", exact: true }).click();
    await page.waitForFunction((w) => document.querySelector("aside:not([hidden]) canvas")?.width > w, normalWidth);
    await pdf.getByText("125%", {exact: true}).waitFor();
    await pixels("green");
    for (const name of ["上一页", "缩小", "下一页", "放大"]) {
      await pdf.getByRole("button", { name, exact: true }).dispatchEvent("click");
    }
    await pdf.getByText("3 / 3").waitFor();
    await pixels("green");

    const activeCanvas = await pdf.locator("canvas").elementHandle();
    const readsAfterRetry = core.calls.filter(call => call.method === "resource.get" && call.params.id === seed.pdf).length;
    await businessShot(page, "R04", "narrow-page-three");
    await page.setViewportSize({ width: 1400, height: 900 });
    await pdf.getByText("3 / 3").waitFor();
    await pixels("green");
    await businessShot(page, "R04", "expanded-page-three");
    await close(pdf);
    await chip("three-pages.pdf").click();
    await pdf.getByText("3 / 3").waitFor();
    await pixels("green");
    assert.equal(await activeCanvas.evaluate(node => node.isConnected), true, "布局变化不得换掉原 PDF 视图");
    assert.equal(core.calls.filter(call => call.method === "resource.get" && call.params.id === seed.pdf).length, readsAfterRetry);
    const download = page.waitForEvent("download");
    await pdf.getByRole("link", { name: "下载 PDF" }).click();
    assert.equal((await download).suggestedFilename(), "three-pages.pdf");
    await close(pdf);
    await editor.waitFor();
    assert.equal(await editor.inputValue(), "保留这段验收草稿");
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.emulateMedia({ colorScheme: "dark" });
    await chip("three-pages.pdf").click();
    assert.equal(await mode(), "expanded");
    await pdf.getByText("125%", {exact: true}).waitFor();
    await pixels("green");
    assert.equal(await pdf.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(29, 31, 34)");
    await businessShot(page, "R04", "dark-expanded");
    assert.equal(await pdf.locator("canvas").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)");
    await close(pdf);
    await page.emulateMedia({ colorScheme: "light" });
    let startRead, releaseRead;
    const reading = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("未启动延迟 PDF 读取")), 8000);
      timer.unref();
      startRead = () => { clearTimeout(timer); resolve(); };
    });
    reading.catch(() => {}); // 若先失败在界面等待处，不额外产生未处理的 Promise。
    pendingPdf = { read: startRead, release: new Promise(resolve => { releaseRead = resolve; }) };
    const brokenTrigger = chip("broken.pdf");
    await brokenTrigger.click();
    const brokenPdf = panel("broken.pdf");
    await brokenPdf.getByText("正在加载 PDF…").waitFor();
    await reading;
    await close(brokenPdf);
    releaseRead();
    assert.equal(await mode(), "inline");
    assert.equal(await page.locator(".resource-panel:not([hidden])").count(), 0);
    assert.equal(await brokenTrigger.evaluate(el => document.activeElement === el), true);
    // 打开另一个已登记资源，确认上一条晚到响应没有占掉这一个位置。
    await chip("three-pages.pdf").click();
    await pdf.getByText("3 / 3").waitFor();
    assert.equal(await page.locator(".resource-panel:not([hidden])").count(), 1);
    assert.equal(await brokenPdf.count(), 0);
    await close(pdf);
    await brokenTrigger.click();
    await brokenPdf.getByText(/PDF 当前无法解析/).waitFor();
    await brokenPdf.getByRole("link", { name: "下载 PDF" }).waitFor();
    assert.match(await brokenPdf.getByRole("status").allTextContents().then(values => values.join(" ")), /PDF 当前无法解析/,
      "PDF 解码失败同样应有可播报的状态");
    await businessShot(page, "R04", "invalid-pdf");
    const retryPdf = brokenPdf.getByRole("button", { name: "重试" });
    await retryPdf.focus();
    await retryPdf.press("Enter");
    await brokenPdf.getByRole("status").filter({ hasText: "PDF 当前无法解析" }).waitFor();
    assert.equal(await brokenPdf.getByRole("region", { name: "资源预览内容" })
      .evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Tab");
    assert.equal(await brokenPdf.getByRole("link", { name: "下载 PDF" })
      .evaluate(el => el === document.activeElement), true);
    await close(brokenPdf);
    pass("三页 PDF 实际绘制，缩放视口及收起重开保留第 3 页和同一视图；加载中关闭不会重新打开，坏文件可回退");

    const oldCard = page.locator("article", { hasText: "旧版网页：" }).getByRole("button", { name: /calculator.html/ });
    const newCard = page.locator("article", { hasText: "新版网页卡片如下。" }).getByRole("button", { name: "打开预览：calculator", exact: true });
    const website = panel("calculator.html");
    assert.equal(await website.count(), 0, "完整网页不能自动开右栏");
    assert.equal(core.calls.filter((r) => r.method === "resource.get" && r.params.id === seed.web).length, 0,
      "完整网页点击前不应读取、运行");
    const calculator = website.frameLocator("iframe");
    await oldCard.click();
    assert.equal(await website.locator("iframe").getAttribute("sandbox"), "allow-scripts");
    await calculator.getByRole("heading", {name:"复利计算器", exact:true}).waitFor();
    assert.equal(await mode(), "expanded");
    const activeFrame = await website.locator("iframe").elementHandle();
    await calculator.locator("#principal").fill("20000");
    await calculator.locator("#result").filter({hasText: "93,219"}).waitFor();
    await page.setViewportSize({width:900,height:825});
    assert.equal(await activeFrame.evaluate((el) => el.isConnected), true, "缩放窗口不重建网页");
    assert.equal(await calculator.locator("#principal").inputValue(), "20000", "缩放窗口不重置已输入参数");
    await businessShot(page, "R06", "interactive-expanded");
    await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith("yunyi:resource:") && localStorage.getItem(key).includes("20000")));
    await website.getByRole("button", {name:"查看源码"}).click();
    assert.match(await website.locator("pre").innerText(), /复利计算器/);
    await businessShot(page, "R06", "source-view");
    await website.getByRole("button", {name:"查看页面"}).click();
    await calculator.locator("#result").filter({hasText: "93,219"}).waitFor();
    const sourceRestored = await calculator.locator("#principal").inputValue();
    await close(website);
    await newCard.click();
    await calculator.getByRole("heading", {name:"新版复利计算器", exact:true}).waitFor();
    assert.equal(await calculator.locator("#principal").inputValue(), "30000");
    await businessShot(page, "R06", "version-two");
    await close(website);
    assert.equal(sourceRestored, "20000", "切源码再回来要保留参数");
    pass("完整网页只在点击后加载；缩放窗口不重载，源码切换和多版本状态独立");

    const demoId = await page.locator("article").filter({ has: page.locator('iframe[title="inline-calculator.html"]') }).getAttribute("id");
    assert.match(demoId, /^msg-\d+$/);
    const demoArticle = page.locator(`article#${demoId}`);
    const inlineDemo = demoArticle.frameLocator("iframe");
    const inlineSlider = inlineDemo.getByRole("slider", { name: "初始本金" });
    await inlineSlider.waitFor().catch(async (error) => {
      const observed = await page.locator("article").evaluateAll((articles) => articles.filter((a) =>
        a.textContent?.includes("复利演示") || a.querySelector('iframe[title="inline-calculator.html"]')
      ).map((a) => ({ text: a.textContent?.slice(0, 200), frames: a.querySelectorAll("iframe").length })));
      throw new Error("内嵌滑杆未出现：" + JSON.stringify(observed), { cause: error });
    });
    await inlineSlider.press("ArrowRight");
    const adjusted = await inlineSlider.inputValue();
    assert.notEqual(adjusted, "10000");
    assert.equal(await panel("inline-calculator.html").count(), 0, "操作内嵌滑杆不应打开预览");
    await businessShot(page, "R05", "inline-adjusted");
    const expand = demoArticle.getByRole("button", {name: /放大查看|展开演示/});
    await expand.focus();
    await expand.click();
    const expanded = panel("inline-calculator.html");
    const sliderExpanded = expanded.frameLocator("iframe").getByRole("slider", { name: "初始本金" });
    await sliderExpanded.waitFor();
    await page.waitForFunction((value) => Object.values(localStorage).some((entry) =>
      entry.includes('"principal":' + value)), adjusted);
    assert.equal(await sliderExpanded.inputValue(), adjusted, "预览使用同一版本已保存的参数");
    await businessShot(page, "R05", "expanded-retaining-value");
    const expandedSlider = expanded.frameLocator("iframe").getByRole("slider", { name: "初始本金" });
    await expandedSlider.press("ArrowRight");
    const fromExpanded = await expandedSlider.inputValue();
    assert.notEqual(fromExpanded, adjusted);
    await close(expanded);
    await inlineSlider.waitFor();
    assert.equal(await inlineSlider.inputValue(), fromExpanded, "放大视图的参数应同步回同一版本内嵌演示");
    await page.setViewportSize({width: 320, height: 760});
    await demoArticle.getByRole("button", { name: "打开预览：inline-calculator", exact: true }).waitFor();
    assert.equal(await demoArticle.locator("iframe").count(), 0);
    await page.setViewportSize({width: 1400, height: 900});
    await inlineSlider.waitFor();
    assert.equal(await inlineSlider.inputValue(), fromExpanded, "恢复宽度后内嵌演示与参数接续");

    const wideCard = page.locator("article").getByRole("button", { name: "打开预览：wide-demo", exact: true });
    const rejectedInline = wideCard.locator("xpath=ancestor::article[1]");
    await wideCard.waitFor();
    assert.equal(await rejectedInline.locator("iframe").count(), 0, "横向裁切的演示只保留入口");
    assert.equal(await panel("wide-demo.html").count(), 0, "降级不能自动打开右栏");
    await wideCard.click();
    const wide = panel("wide-demo.html");
    await wide.frameLocator("iframe").getByRole("heading", { name: "Wide demo" }).waitFor();
    assert.equal(await mode(), "expanded");
    await close(wide);
    pass("小演示就地操作且放大保留参数；超宽演示安全降级为手动入口");

    const brokenThumb = page.getByTitle("打开broken-upload.png");
    await brokenThumb.getByText("图片无法解码").waitFor();
    await brokenThumb.getByText("broken-upload.png", { exact: true }).waitFor();
    assert.equal(await brokenThumb.locator("img").count(), 0, "用户的坏附件也保留命名入口");
    const brokenCard = page.getByTitle("打开broken.png");
    await brokenCard.getByText("图片无法解码").waitFor();
    assert.equal(await brokenCard.locator("img").count(), 0, "对话不保留浏览器破图占位");
    assert.equal(await panel("broken.png").count(), 0, "失败时不自动打开右侧");
    await brokenCard.scrollIntoViewIfNeeded();
    await businessShot(page, "R01", "inline-invalid-image");
    await brokenCard.click();
    const brokenImage = panel("broken.png");
    await brokenImage.getByText(/图片.*无法/).waitFor();
    await brokenImage.getByRole("button", { name: "重试" }).waitFor();
    await businessShot(page, "R01", "invalid-image");
    await close(brokenImage);
    await brokenCard.getByText("图片无法解码").waitFor();
    pass("坏图片显示明确的解码失败，不留空白");

    for (const [name, content, state] of [
      ["readme.txt", "纯文本完整内容。", "plain-text"],
      ["example.py", "def sample():\n    return 42", "code"],
    ]) {
      await chip(name).click();
      const textPanel = panel(name);
      await textPanel.locator("pre").filter({ hasText: content.split("\n")[0] }).waitFor();
      assert((await textPanel.locator("pre").innerText()).includes(content));
      await businessShot(page, "R03", state);
      await close(textPanel);
    }
    pass("纯文本与代码由真实资源接口读取，在对应预览保留内容和缩进");
    const source = page.getByRole("button", { name: /delivery-evidence\.txt · 第 29 段/ });
    const cited = panel("delivery-evidence.txt");
    let releaseCitation;
    const citationReleased = new Promise(resolve => { releaseCitation = resolve; });
    const citationReading = new Promise(read => { pendingCitation = {read, release:citationReleased}; });
    try {
      await source.focus();
      await source.press("Enter");
      await citationReading;
      await editor.fill("等资料时继续写的草稿");
      await editor.evaluate(el => el.setSelectionRange(2,5));
    } finally { releaseCitation(); }
    const marker = cited.getByLabel("引用位置：第 29 段", {exact:true});
    await marker.waitFor();
    assert.match(await marker.innerText(), /第 29 段约定交付验收/);
    assert(await marker.evaluate(el => {
      const area = el.closest(".text-view"), bounds = area.getBoundingClientRect();
      const target = el.getBoundingClientRect();
      return area.scrollTop > 0 && target.top >= bounds.top && target.bottom <= bounds.bottom;
    }), "即使保留输入焦点，也要把引用位置滚到可读区域");
    await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await editor.evaluate(el => el === document.activeElement),
      "资料读取回执到达时不能从正在编辑的草稿夺走键盘焦点");
    assert.deepEqual(await editor.evaluate(el=>[el.selectionStart, el.selectionEnd]),[2,5]);
    assert.equal(await editor.inputValue(),"等资料时继续写的草稿");
    await close(cited);
    await editor.fill("");
    await source.focus();
    await source.press("Enter");
    await marker.waitFor();
    await page.waitForFunction(el=>el===document.activeElement, await marker.elementHandle(), {timeout:3500})
      .catch(() => assert.fail("正常键盘打开时，焦点仍可跟随引用位置"));
    await close(cited);
    pass("延迟的文本引用精确定位，保留编辑器焦点、草稿、选区");


    if (seed.video) {
      const preview = page.locator("article", { hasText: "视频演示" });
      const inlineVideo = preview.locator("video");
      await inlineVideo.waitFor();
      await inlineVideo.evaluate(el => { el.muted = true; return el.play(); });
      await page.waitForFunction(() => document.querySelector("article video")?.currentTime > 0.2);
      assert.equal(await inlineVideo.getAttribute("controls"), "");
      await inlineVideo.scrollIntoViewIfNeeded();
      await businessShot(page, "R02", "inline-playing");
      const at = async (video) => {
        await video.waitFor();
        const handle = await video.elementHandle();
        await page.waitForFunction(el => el.readyState >= 1 && !el.seeking, handle);
        const position = await handle.evaluate(el => ({time:el.currentTime, paused:el.paused}));
        await handle.dispose();
        return position;
      };
      await inlineVideo.evaluate(async (el) => {
        el.pause();
        await new Promise(resolve => {
          el.addEventListener("seeked", resolve, {once:true});
          el.currentTime = 0.47;
        });
      });
      const inlineAt = await at(inlineVideo);
      assert(Math.abs(inlineAt.time-0.47)<.04, "对话内视频实际定位到首秒中的位置");
      await preview.getByRole("button", { name: /展开播放|放大/ }).click();
      const videoPane = panel("sample.webm");
      const sideVideo = videoPane.locator("video");
      await sideVideo.waitFor();
      await page.waitForFunction(() => document.querySelector("aside video")?.duration > 0);
      assert.equal(await sideVideo.getAttribute("controls"), "");
      const sideAt = await at(sideVideo);
      assert(sideAt.paused && Math.abs(sideAt.time-inlineAt.time)<.04,
        `打开右侧停在当前进度，不自动播放：${inlineAt.time} → ${sideAt.time}`);
      await businessShot(page, "R02", "side-playback");
      await sideVideo.evaluate(async (el) => { el.muted = true; el.playbackRate = 0.5; await el.play(); });
      await page.waitForFunction(() => document.querySelector("aside video")?.currentTime > 0.8);
      await videoPane.getByRole("button", {name:"收起",exact:true}).evaluate(button => {
        button.addEventListener("click", () => {
          window.__videoPositionAtClose = button.closest("aside").querySelector("video").currentTime;
        }, {once:true, capture:true});
      });
      await close(videoPane);
      const returnAt = await page.evaluate(() => window.__videoPositionAtClose);
      const inlineRestored = await at(inlineVideo);
      assert(returnAt >= .8 && returnAt < 1.8 && inlineRestored.paused && Math.abs(inlineRestored.time-returnAt)<.04,
        `关闭正在播放的侧栏，保留实际时间且不自动播放：${returnAt} → ${inlineRestored.time}`);
      console.log("VIDEO_POSITION", {inline:inlineAt.time,side:sideAt.time,closed:returnAt,restored:inlineRestored.time});

      const brokenInline = page.locator("article", {hasText:"损坏视频"});
      const fallback = brokenInline.getByRole("button", {name:/invalid\.webm.*无法播放/});
      await fallback.waitFor();
      assert.equal(await brokenInline.locator("video").count(), 0, "不应留下无反馈的黑播放器");
      await fallback.click();
      const corruptVideo = panel("invalid.webm");
      await corruptVideo.getByRole("status").getByText(/视频无法播放.*编码/).waitFor();
      await corruptVideo.getByRole("button", {name:"重试", exact:true}).click();
      const downloadLink = corruptVideo.getByRole("link", {name:"下载视频", exact:true});
      await downloadLink.waitFor();
      assert.equal(await downloadLink.getAttribute("download"),"invalid.webm");
      await businessShot(page, "R02", "readable-video-error");
      await close(corruptVideo);
      pass("视频内嵌和右侧可播放；坏视频在两处显示明确反馈，失败后可重试或下载");
    } else {
      console.log("SKIP R02 本机无可用 ffmpeg VP9 编码器");
    }

    const external = page.getByRole("link", { name: "外部验收链接" });
    await external.waitFor();
    await external.scrollIntoViewIfNeeded();
    await businessShot(page, "R07", "dialogue-link");
    const popupCount = context.pages().length;
    const externalUrl = "https://example.test/yunyi-resource-audit";
    const handoff = path.join(data, "external-link.json");
    await editor.fill("仍在编辑的草稿");
    await external.focus();
    await external.press("Enter");
    const web = page.getByRole("complementary", {name:"网页预览"});
    await web.getByText("正在加载网页…").waitFor();
    await page.waitForFunction(() => window.__webSteps.some(step => step.action === "open"));
    const start = await page.evaluate(() => window.__webSteps.find(step => step.action === "open"));
    assert.equal(start.url, externalUrl);
    assert.ok(start.bounds[0] >= 0 && start.bounds[1] > 0 && start.bounds[2] > 0);
    assert.equal(await web.locator("iframe").count(), 0, "不把远程页面塞进本地 iframe");
    assert.equal(core.calls.filter(call => call.method === "browser.open").length, 0);
    assert.equal(context.pages().length, popupCount);
    assert.equal(await editor.inputValue(), "仍在编辑的草稿");
    // Browser verifies the mounted real product UI against the native contract;
    // it cannot claim execution of WebView2.
    await page.evaluate(id => window.__webEvent({id, phase:"ready", url:"https://example.test/next", back:true}), start.id);
    await web.getByText("正在加载网页…").waitFor({state:"hidden"});
    await web.getByRole("button", {name:"返回", exact:true}).click();
    await page.waitForFunction(id => window.__webSteps.some(step => step.action === "back" && step.id === id), start.id);
    await page.setViewportSize({width:950,height:810});
    await page.waitForFunction(({id, bounds}) => window.__webSteps.some(step =>
      step.action === "layout" && step.id === id && step.bounds[2] !== bounds[2]), start);
    await close(web);
    await page.waitForFunction(id => window.__webSteps.some(step => step.action === "hide" && step.id === id), start.id);
    await external.click();
    await web.getByRole("button", {name:"返回",exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.__webSteps.filter(step => step.action === "open").length), 1);
    await businessShot(page, "R07", "web-expanded-frame");
    // Old callbacks must not replace the current address or create an external tab.
    await page.evaluate(id => {
      window.__webEvent({id:id + 100, phase:"ready", url:"https://stale.test/"});
      window.__webEvent({id, phase:"failed"});
    }, start.id);
    await web.getByText("网页加载失败。").waitFor();
    await page.evaluate(() => { window.__holdNextWebRetry = true; });
    const reload = web.getByRole("button", {name:/^(重试|刷新|正在重试…)$/});
    await reload.focus();
    await reload.press("Enter");
    await page.waitForFunction(() => typeof window.__releaseWebRetry === "function");
    let disabledWhilePending;
    try {
      await page.keyboard.press("Enter");
      disabledWhilePending = await reload.getAttribute("aria-disabled");
      assert(await reload.evaluate(element => element === document.activeElement), "等待期间键盘焦点保持在当前按钮");
    } finally { await page.evaluate(() => window.__releaseWebRetry()); }
    await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(id => window.__webSteps.filter(step =>
      step.id === id && ["retry","reload"].includes(step.action)).length, start.id),1,
      "原生预览还没接收第一次重试时，重复按键不可再排队一个刷新");
    assert.equal(disabledWhilePending, "true", "等待接收时要提示操作暂不可重复");
    await page.waitForFunction(id => window.__webSteps.some(step => step.action === "retry" && step.id === id && step.url === "https://example.test/next"), start.id);
    await page.evaluate(id => window.__webEvent({id, phase:"ready", url:"https://example.test/next", back:true}), start.id);
    await web.getByRole("button", {name:"刷新",exact:true}).waitFor();
    await page.evaluate(id => {
      window.__rejectNextWebRetry = true;
      window.__webEvent({id, phase:"failed"});
    }, start.id);
    await web.getByRole("button", {name:"重试",exact:true}).press("Enter");
    await web.getByRole("status").getByText("无法完成操作，请重试。", {exact:true}).waitFor();
    assert.equal(await web.getByRole("button", {name:"重试",exact:true}).getAttribute("aria-disabled"),null,
      "失败回执也必须释放重试能力");


    assert.equal(fs.existsSync(handoff), false);
    await web.getByRole("button", {name:"在浏览器中打开"}).click();
    for (let i = 0; !fs.existsSync(handoff) && i < 50; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(handoff, "utf8")),
      { url: "https://example.test/next", new: 2 });
    await close(web);
    await page.waitForFunction(() => document.activeElement?.textContent === "外部验收链接");
    pass("外链默认在同一主区展开；收起与恢复保留同一原生会话，历史和重试不外开，手动外开才调用真实核心");

    await page.evaluate(() => { window.__webUnavailable = true; });
    await page.setViewportSize({width: 720, height: 800});
    await external.click();
    await web.getByText("当前环境无法加载内置网页。").waitFor();
    assert.equal(core.calls.filter(call => call.method === "browser.open").length, 1);
    assert.equal(context.pages().length, popupCount);
    await close(web);
    await page.setViewportSize({width: 1400, height: 900});
    await editor.fill("");
    pass("原生预览不可用时留在应用内，不自动打开浏览器");

    await page.evaluate(() => { window.__webUnavailable = false; });
    await chip("note.md").click();
    const docPreview = panel("note.md");
    const documentLink = docPreview.getByRole("link", { name: "文档里的外链" });
    await documentLink.focus();
    await documentLink.press("Enter");
    await web.waitFor();
    await page.waitForFunction(() => window.__webSteps.some(step =>
      step.action === "open" && step.url === "https://example.test/note-source"));
    assert.equal(core.calls.filter(call => call.method === "browser.open").length, 1);
    await close(web);
    await docPreview.waitFor();
    assert.equal(await documentLink.evaluate(link => document.activeElement === link), true,
      "从子网页返回原文档后，键盘焦点应回到刚才打开的来源链接");
    await close(docPreview);
    pass("键盘打开文档外链后，关闭网页返回原文档和原链接，不代用户外开");

    await chip("delivery.zip").click();
    const archive = panel("delivery.zip");
    await archive.getByText(/此格式无法在云仪中预览/).waitFor();
    assert.equal(await archive.locator("pre").count(), 0);
    const archiveDownload = page.waitForEvent("download");
    await archive.getByRole("link", { name: "下载原文件" }).click();
    const exported = await archiveDownload;
    assert.equal(exported.suggestedFilename(), "delivery.zip");
    assert.deepEqual(fs.readFileSync(await exported.path()), fs.readFileSync(path.join(data, "resources", seed.archive, "1.bin")));
    await businessShot(page, "R03", "archive-download");
    await close(archive);
    pass("二进制附件以下载呈现，原件逐字节一致");

    await page.setViewportSize({ width: 680, height: 460 });
    await chip("three-pages.pdf").click();
    for (let i = 0; i < 3; i++) await pdf.getByRole("button", { name: "放大", exact: true }).click();
    await pdf.getByText("200%", {exact: true}).waitFor();
    await page.waitForFunction(el => el.scrollHeight - el.clientHeight > 100, await pdfScroller.elementHandle());
    await pdfScroller.evaluate(el => { el.scrollTop = 85; });
    await page.waitForFunction(id => JSON.parse(localStorage.getItem("yunyi:resource:" + id + "/1") ?? "{}")?.pdfPosition?.top === 85, seed.pdf);
    const previousCalls = core.calls;
    await core.close();
    core = startCore(data);
    await core.ready;
    // 让自动恢复的 PDF 在切回对话后才完成绘制，覆盖隐藏容器高度为零的情况。
    await page.addInitScript(() => { window.__yunyiHoldPdfPage = 3; });
    await page.reload();
    await page.waitForFunction(() => typeof window.__yunyiReleasePdfPage === "function");
    try {
      await transcript();
    } finally {
      await page.evaluate(() => window.__yunyiReleasePdfPage?.());
    }
    await page.locator('aside[hidden] .pdf-canvas[aria-busy="false"]').waitFor({ state: "attached" });
    await oldCard.click();
    await calculator.locator("#principal").waitFor();
    await calculator.locator("#result").filter({hasText: "93,219"}).waitFor();
    await close(website);
    await chip("three-pages.pdf").click();
    await pdf.getByText("3 / 3").waitFor();
    await pixels("green");
    assert.ok(await pdf.locator("canvas").evaluate((el) => el.width) > normalWidth);
    assert.equal(await pdfScroller.evaluate(el => el.scrollTop), 85, "重启后恢复当前页内阅读位置");
    assert.equal([...previousCalls, ...core.calls].some((call) => call.method.startsWith("chat.")), false);
    assert.deepEqual(pageErrors, []);
    pass("重启核心后旧版网页和 PDF 状态恢复；预览未发起模型调用、无未处理页面错误");
  } finally {
    await browser?.close();
    server.close();
    await core.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
}
const stressFixtures = ["--cache-pressure", "--history-pagination", "--table-download"];
const selectedFixture = stressFixtures.find(flag => process.argv.includes(flag));
async function runScenarios() {
  for (const fixture of selectedFixture ? [selectedFixture] : ["", ...stressFixtures]) await main(fixture);
}
runScenarios().catch((error) => { console.error(error); process.exitCode = 1; });
