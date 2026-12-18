/**
 * 桌面验收（真实供应商）：在真实窗口里发送一条真实提问，核对流式回答、组件渲染
 * 与重开后的持久化。
 *
 * 前置：以 `--remote-debugging-port=39333` 启动的桌面应用，数据目录由
 * `experiments/providers/seed-real-provider.py` 复制了日常供应商配置。
 *
 * 用法：node experiments/providers/verify-real-ui.cjs [输出目录]
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const out = process.argv[2] || process.env.TEMP;
const workspace = process.argv[3];
const restarting = process.argv[4] === "restart";
const dist = path.join(__dirname, "../..", "apps", "desktop", "dist");
const question =
  "请用比较表列出三种早餐搭配的热量、准备时间和价格，再用两句话给结论。";
const shots = [];
let connection;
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

async function waitTimeline(timeline, select, timeout, missing) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = select(await timeline());
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw new Error(missing);
}

async function submitQuestion(page, timeline, text) {
  const previous = Math.max(0, ...(await timeline()).messages.map(message => message.id));
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  await editor.fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click({ timeout: 120000 });
  // Default reading view need not show a user bubble. Use the current
  // submission's persisted ID, even if previous text matches the same prompt.
  const row = await waitTimeline(timeline, ({messages}) =>
    messages.find(message => message.role === "用户" && message.id > previous && message.body === text),
    30000, "桌面未登记新问题");
  return row.id;
}

function hasTable(node) {
  if (!node || typeof node !== "object") return false;
  return node.type === "table" || (Array.isArray(node.children) && node.children.some(hasTable));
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
  connection = browser;
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(60000);

  async function request(method, params = {}) {
    return page.evaluate(async ({ method, params }) => {
      const request = {
        version: 1,
        kind: "request",
        id: crypto.randomUUID(),
        method,
        params,
      };
      const response = await window.__TAURI_INTERNALS__.invoke("core_request", {
        request,
      });
      if (response.error) throw new Error(response.error);
      return response.result;
    }, { method, params });
  }
  const timeline = () => request("timeline");

  if (!process.env.YUNYI_E2E_INSTALLER) await page.route("http://tauri.localhost/**", serve);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("textarea");
  // 重载可能打断首次连接；必要时点一次重新连接，再等核心就绪。
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await page.locator(".sr-only", { hasText: "本地核心已连接" }).count()) break;
    const retry = page.getByRole("button", { name: "重新连接" });
    if (await retry.count()) await retry.first().click().catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (!(await page.locator(".sr-only", { hasText: "本地核心已连接" }).count())) {
    await page.screenshot({ path: path.join(out, "yunyi-real-failed.png") });
    throw new Error("核心没有连上：" + (await page.locator("body").innerText()).slice(0, 300));
  }
  if (workspace) {
    await verifyExecution(page, timeline, request);
    return;
  }
  const questionId = await submitQuestion(page, timeline, question);
  const stored = await waitTimeline(timeline, ({messages}) => {
    const submitted = messages.find(message => message.id === questionId);
    if (submitted?.status === "失败") throw new Error("真实回答失败：" + JSON.stringify(submitted.detail));
    return messages.find(message => message.role === "云仪" && message.reply_to === questionId);
  }, 240000, "核心时间线里没有对应回答");
  check(stored.status === "完成", "回答状态为完成");
  check(!stored.detail?.partial, "没有残留的流式片段");
  check((stored.detail?.components ?? []).some(component => component.type === "panel" && hasTable(component.layout)),
    "保存的面板组件包含比较表");
  check(stored.body.trim().length > 20, "回答正文不只包含组件");

  const reply = page.locator(`article[data-author="assistant"]#msg-${stored.id}`);
  const table = reply.locator("[data-answer-composition] .panel table").first();
  await table.waitFor({ timeout: 30000 });
  check((await table.locator("thead th").count()) >= 2, "真实回答渲染为可排序表格");
  check((await table.locator("tbody tr").count()) >= 2, "表格至少两行数据");
  await page.screenshot({ path: path.join(out, "yunyi-real-reply.png") });
  shots.push(path.join(out, "yunyi-real-reply.png"));

  // 重开后按原答复 ID 核对，避免碰巧匹配到类似正文。
  await page.reload({ waitUntil: "load" });
  await table.waitFor({ timeout: 60000 });
  check(true, "重开后同一回答与表格仍在");

  console.log(`SHOTS ${shots.join(";")}`);
}

async function verifyExecution(page, timeline, request) {
  const followup = "把上一轮算出来的数乘以二，只告诉我结果。";
  const trust = page.locator('section[aria-label="授权云仪使用全部功能"]');
  const fixture = path.join(workspace, "notes.md");
  async function send(text) {
    const id = await submitQuestion(page, timeline, text);
    check(Number.isSafeInteger(id), "桌面已提交新问题");
    return id;
  }
  async function reply(id, expected, visible = true) {
    const until = Date.now() + 120000;
    while (Date.now() < until) {
      const data = await timeline();
      const answer = data.messages.find((row) => row.reply_to === id);
      const user = data.messages.find((row) => row.id === id);
      if (user?.status === "失败") throw new Error(JSON.stringify(user.detail));
      if (answer && expected.test(answer.body)) {
        if (visible) await page.locator(`#msg-${answer.id}`).waitFor();
        return answer;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    throw new Error(`未收到符合预期的回答 ${id} ${expected}: ${JSON.stringify((await timeline()).messages.slice(-3))}`);
  }
  if (restarting) {
    const data = await timeline();
    for (const [text, result] of [["计算 17 加 6，简短解释。", /23/], [followup, /46/]]) {
      const previous = data.messages.find((row) => row.body === text);
      check(previous, "重启保留原问题");
      await reply(previous.id, result, false);
    }
    await send("查看你的权限");
    const status = page.locator('section[aria-label="当前执行授权"]').last();
    await status.getByText("未授权", { exact: true }).waitFor();
    check(fs.readFileSync(fixture, "utf8").includes("# 新标题"), "重启后仍未授权，文件结果保留");
    return;
  }
  fs.writeFileSync(fixture, "# 初始标题\n\n保留段落 SIGNAL-78\n", "utf8");
  const ordinary = await send("计算 17 加 6，简短解释。");
  await page.waitForFunction(
    (id) => !!document.getElementById(`reply-in-progress-${id}`),
    ordinary,
    { timeout: 20000 },
  );
  await reply(ordinary, /23/);
  await reply(await send(followup), /46/);
  await reply(await send("聊聊 Windows 上查询电脑的 CPU 型号通常有什么用途？只解释用途。"), /CPU|处理器/i);
  const hardware = await reply(await send("你能做什么？"), /CPU|处理器|硬件/i);
  await reply(await send("我想了解本地 Markdown 笔记的整理方法，只聊方法。"), /笔记|Markdown/i);
  const files = await reply(await send("你能帮我做什么？"), /笔记|Markdown/i);
  check(hardware.body !== files.body, "能力回答随硬件与笔记话题变化");
  check([hardware, files].every(({ body }) => /工作目录/.test(body) && /授权/.test(body)), "能力回答说明缺目录和授权");
  check(!(await timeline()).surfaces.some((surface) => ["config", "execution_trust", "approval"].includes(surface.kind)), "纯能力问答不触发配置或审批");

  const edit = "请把工作目录里的 notes.md 第一行标题改为「新标题」，其余内容保持原样。";
  const first = await send(edit);
  const folder = page.locator(".surface-config").filter({ hasText: "本地工作目录" }).last();
  await folder.locator('input[type="text"]').fill(workspace);
  const configCard = (await timeline()).surfaces.find((surface) => surface.message === first && surface.kind === "config");
  await folder.getByRole("button", { name: "保存" }).click();
  await trust.getByRole("button", { name: "取消任务" }).waitFor();
  check(fs.readFileSync(fixture, "utf8").startsWith("# 初始标题"), "保存目录后原任务继续，授权前无写入");
  const oldGrant = (await timeline()).surfaces.find((surface) => surface.kind === "execution_trust" && surface.phase === "pending");
  check(oldGrant.message === first, "续跑审批关联原问题");
  const replay = await request("surface.act", {
    id: configCard.id, revision: configCard.revision, action: "submit", value: workspace, via: "form",
  });
  check(replay.applied === false, "重复提交原配置卡无效");
  await trust.getByRole("button", { name: "取消任务" }).click();
  check(fs.readFileSync(fixture, "utf8").startsWith("# 初始标题"), "拒绝授权后文件不变");

  const second = await send(edit);
  await trust.getByRole("button", { name: "永久授权全部功能" }).click();
  await reply(second, /新标题|已修改|已更新/);
  check(fs.readFileSync(fixture, "utf8").replaceAll("\r\n", "\n") === "# 新标题\n\n保留段落 SIGNAL-78\n", "编辑仅改变指定标题");
  await reply(await send("读取 notes.md，告诉我保留段落的标记。"), /SIGNAL-78/);
  const created = await send("新建文件 copy.txt，只写入 COPY-91。");
  await reply(created, /COPY-91|copy\.txt/i);
  check(fs.readFileSync(path.join(workspace, "copy.txt"), "utf8").trim() === "COPY-91", "授权后通过桌面新建文件");
  const command = await send("请用 PowerShell 计算 19 * 7，把输出写进 command-result.txt 并告诉我数值。实际执行并确认结束后再回答。");
  await reply(command, /133/);
  const data = await timeline();
  check(data.surfaces.some((surface) => surface.message === command && surface.kind === "run" && surface.state === "完成"), "PowerShell 任务有已完成的执行记录");
  check(/133/.test(fs.readFileSync(path.join(workspace, "command-result.txt")).toString("utf8").replaceAll("\0", "")), "PowerShell 的实际输出落盘");
  await page.screenshot({ path: path.join(out, "yunyi-real-execution.png") });
  await send("撤回你的全部授权");
  await page.getByRole("button", { name: "确认撤回" }).click();
  const pending = await send(
    "请发起一项新的文件任务：调用本地文件工具，把 notes.md 的标题改为「不应写入」。如果缺少授权，请让核心显示授权卡，我会在卡上选择。",
  );
  await trust.getByRole("button", { name: "取消任务" }).click();
  await trust.getByRole("button", { name: "取消任务" }).waitFor({ state: "hidden" });
  check(fs.readFileSync(fixture, "utf8").startsWith("# 新标题"), "撤权后下一次写入重新等待授权");
  const cards = (await timeline()).surfaces.filter((surface) => surface.kind === "execution_trust");
  check(cards.some((surface) => surface.message === pending && surface.phase === "settled"), "新审批取消后关闭");
  check(cards.some((surface) => surface.id === oldGrant.id && !surface.actions.length), "旧审批卡不可再次操作");
  const stale = await request("surface.act", {
    id: oldGrant.id, revision: oldGrant.revision, action: "grant_all",
  });
  check(stale.applied === false, "核心拒绝旧审批版本");
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
}).finally(() => connection?.close());
