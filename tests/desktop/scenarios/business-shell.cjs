const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { businessShot } = require("../support/business-evidence.cjs");

async function businessShell(page, { data, calls, holdResponse }) {
  page.setDefaultTimeout(12000);
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const openOld = page.getByRole("button", { name: "更早的记录", exact: true });
  const history = page.getByRole("region", { name: "连续对话", exact: true });
  const old = page.getByText("历史验收第 001 条", { exact: true });
  const latest = page.getByText("历史验收第 102 条", { exact: true });
  await editor.fill("查看连续对话");
  await editor.press("Enter");
  await history.waitFor();
  await latest.waitFor();
  assert.equal(await old.count(), 0);
  await openOld.click();
  await old.waitFor({ state: "attached" });
  assert.equal(await latest.count(), 1, "向前加载后仍保留原记录");
  // Reproduce the native notification IPC shape at the test transport boundary.
  const oldId = JSON.parse(fs.readFileSync(path.join(data, "old-message.json"), "utf8"));
  await page.evaluate((message) => window.__deliveryDispatch({message, item:null}, "open-reminder"), oldId);
  const oldArticle = history.locator("#msg-" + oldId);
  await page.waitForFunction(node => node.classList.contains("highlight"), await oldArticle.elementHandle());
  // Reload to reset the loaded history, then route to the same old message from outside the current page.
  await page.reload();
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  assert.equal(await old.isVisible(), false);
  await page.evaluate((message) => window.__deliveryDispatch({message, item:null}, "open-reminder"), oldId);
  await old.waitFor();
  const recent = page.getByRole("button", { name: "返回最新记录", exact: true });
  await recent.waitFor();
  const cue = oldArticle.locator(":scope > .body");
  assert(await cue.evaluate(el => {
    const row = el.closest("article");
    return row.classList.contains("highlight")
      && getComputedStyle(row).outlineStyle === "none"
      && getComputedStyle(el).outlineStyle === "solid"
      && el.offsetWidth < row.offsetWidth / 2;
  }), "跳转标记落在目标气泡上，不包围整行");
  await businessShot(page, "A05", "anchored-old-record");
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ colorScheme: "dark" });
  await businessShot(page, "A05", "anchored-narrow-dark");
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(viewport);
  await recent.click();
  await latest.waitFor();
  assert.equal(await recent.count(), 0);
  await businessShot(page, "A05", "returned-to-latest");
  console.log("PASS A05 真实 SQLite 上翻、定位旧消息、返回最新；原生提醒入口只替代传输");

  const png = fs.readFileSync(path.join(data, "clipboard-sample.png"));
  const upload = { name: "approval-sample.png", mimeType: "image/png", buffer: png };
  await page.locator('input[type="file"]').setInputFiles(upload);
  await page.getByRole("img", { name: "approval-sample.png" }).waitFor();
  await page.getByRole("button", { name: "移除 approval-sample.png" }).press("Enter");
  assert.equal(await page.getByRole("img", { name: "approval-sample.png" }).count(), 0);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const pasted = Array.from(png);
  await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }, pasted);
  await editor.fill("看看这个图片");
  await editor.press("Control+V");
  const draft = page.locator(".attachment-drafts img");
  await draft.waitFor();
  const removeImage = page.locator(".attachment-draft button");
  async function checkRemoveImage() {
    await removeImage.focus();
    const mark = await removeImage.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      const draft = button.closest(".attachment-draft").getBoundingClientRect();
      const editor = button.closest(".composer").getBoundingClientRect();
      const style = getComputedStyle(button);
      const pixel = document.createElement("canvas").getContext("2d");
      const color = value => {
        pixel.clearRect(0, 0, 1, 1);
        pixel.fillStyle = value;
        pixel.fillRect(0, 0, 1, 1);
        return Array.from(pixel.getImageData(0, 0, 1, 1).data);
      };
      const luminance = value => value.slice(0, 3).map(n => n / 255)
        .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
        .reduce((v, c, i) => v + c * [.2126, .7152, .0722][i], 0);
      const fg = color(style.color), bg = color(style.backgroundColor);
      const a = luminance(fg), b = luminance(bg);
      return { width: bounds.width, height: bounds.height, opaque: bg[3] === 255,
        contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05),
        insideComposer: bounds.left >= editor.left && bounds.right <= editor.right &&
          bounds.top >= editor.top && bounds.bottom <= editor.bottom,
        atThumbnailCorner: Math.abs(bounds.right - draft.right) <= 5 && Math.abs(bounds.top - draft.top) <= 5,
        focused: button === document.activeElement,
        hasOutline: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
    });
    assert(mark.width >= 24 && Math.abs(mark.width - mark.height) <= .5, JSON.stringify(mark));
    assert(mark.opaque && mark.contrast >= 4.5 && mark.insideComposer && mark.atThumbnailCorner && mark.focused && mark.hasOutline, JSON.stringify(mark));
    console.log("PASS A03 移除附件在缩略图角落，底色不受图片影响", await page.viewportSize(), mark);
  }
  await checkRemoveImage();
  await businessShot(page, "A03", "pasted-image-draft");
  await page.setViewportSize({ width: 390, height: 825 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await checkRemoveImage();
  await businessShot(page, "A03", "pasted-image-draft-narrow-dark");
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await editor.press("Enter");
  await page.getByText("模型夹具已收到真实图像输入。", { exact: true }).waitFor();
  const request = calls.findLast(call => call.method === "chat.send");
  assert.equal(request.params.text, "看看这个图片");
  assert.equal(request.params.attachments.length, 1);
  assert.equal(request.params.attachments[0].media_type, "image/png");
  await businessShot(page, "A03", "image-sent");
  console.log("PASS A03 实际剪贴板、图片缩略图删除以及发送到受控模型 HTTP");

  await editor.fill("显示当前任务总览");
  await editor.press("Enter");
  const tasks = page.getByRole("region", { name: "当前任务", exact: true });
  await tasks.waitFor();
  await page.getByText("已展示当前任务。", { exact: true }).waitFor();
  await businessShot(page, "T03", "task-summary");
  console.log("PASS T03 从对话通过真实 show_tasks 呈现任务总览");
  const workspace = path.join(data, "work");
  await editor.fill("请设置默认本地工作目录");
  await editor.press("Enter");
  const form = page.locator(".surface-config").filter({hasText:"本地工作目录"});
  await form.getByRole("textbox", {name:"本地工作目录"}).fill(workspace);
  assert.deepEqual(await form.evaluate(card => {
    const description = card.querySelector("p:not(.surface-state)");
    const heading = card.querySelector("h4");
    const range = document.createRange();
    range.selectNodeContents(description);
    const article = card.closest("article");
    return {
      descriptionAligned: Math.abs(range.getBoundingClientRect().left - heading.getBoundingClientRect().left) <= 1,
      noPromptEcho: !article.querySelector(".body"),
    };
  }), { descriptionAligned: true, noPromptEcho: true });
  await businessShot(page, "C03", "workspace-config-form");
  const saving = holdResponse(packet => packet.method === "surface.act" && packet.params?.action === "submit", { holdEvents: true });
  let saveDeadline;
  try {
    await form.getByRole("textbox", {name:"本地工作目录"}).press("Enter");
    const response = await Promise.race([
      saving.arrived,
      new Promise((_, reject) => {
        saveDeadline = setTimeout(() => reject(Error("配置输入框按 Enter 未提交保存")), 4000);
      }),
    ]);
    assert.equal(response.error, undefined);
    assert.equal(await form.locator(".surface-state").innerText(), "正在保存…",
      "等待核心响应时，不应继续显示等待填写");
    assert(await form.getByRole("button", {name:"保存", exact:true}).isDisabled());
    assert.equal(await page.getByText("正在保存…", {exact:true}).count(), 1, "只在当前卡片上显示进度");
    await businessShot(page, "C03", "workspace-config-saving");
  } finally {
    clearTimeout(saveDeadline);
    saving.release();
  }
  await page.locator(".surface-config[data-state='已完成']").filter({hasText:"本地工作目录"}).waitFor();
  assert.equal(await form.getByRole("button", {name:"保存", exact:true}).count(),0);
  await businessShot(page, "C03", "workspace-config-saved");
  console.log("PASS C03 输入框按 Enter 提交目录配置，真实核心保存后清除待保存操作");

  await editor.fill("输出一份交付长文，带分层标题和列表");
  await editor.press("Enter");
  const document = page.getByRole("region",{name:"当前回答",exact:true}).locator("article[data-author=assistant][data-status=完成]").filter({
    has: page.getByRole("heading", { name: "交付摘要", exact: true }),
  });
  await document.getByRole("heading", { name: "实施步骤", level: 2, exact: true }).waitFor();
  assert.equal(await document.getByRole("heading", {level: 1}).count(), 1);
  assert.equal(await document.getByRole("heading", {level: 2}).count(), 2);
  assert.equal(await document.getByRole("heading", {level: 3}).count(), 2);
  assert.equal(await document.getByRole("listitem").count(), 5);
  assert.equal(await document.locator("strong").innerText(), "重点检查");
  assert.doesNotMatch(await document.innerText(), /##|\*\*/);
  await document.getByRole("heading", {name: "交付摘要", exact: true}).scrollIntoViewIfNeeded();
  await businessShot(page, "A02", "long-document-headings");
  for (const width of [1360, 390]) {
    await page.setViewportSize({width, height: 850});
    const hierarchy = await document.evaluate(el => {
      const style = node => { const css = getComputedStyle(node); return [parseFloat(css.fontSize), Number(css.fontWeight)]; };
      return ["h1", "h2", "h3", "p"].map(tag => style(el.querySelector(".body.markdown " + tag)));
    });
    const [title, section, subheading, body] = hierarchy;
    assert(title[0] > section[0] && section[0] > subheading[0] && subheading[0] > body[0],
      `宽度 ${width} 主标题、小节、子标题和正文应逐级递减：${JSON.stringify(hierarchy)}`);
    assert(title[1] >= section[1] && subheading[1] > body[1], "主标题字重不能低于小节，子标题应强于正文");
    await document.getByText(/^第 18 项：/).scrollIntoViewIfNeeded();
    assert(await page.locator(".composer").isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await businessShot(page, "A02", "long-document-narrow-tail");
  console.log("PASS A02 长文多级 Markdown 标题、列表、重点与窄窗滚动");

  // Seed older grants only in this test's isolated SQLite. The real core
  // still builds the status snapshot and does not execute any permission action.
  const python = process.env.YUNYI_TEST_PYTHON || "python";
  const database = path.join(data, "yunyi.sqlite3");
  const updateTrust = `import sqlite3,sys,json
with sqlite3.connect(sys.argv[1]) as db:
 row=db.execute("SELECT value FROM settings WHERE name='execution_trust'").fetchone()
 print(row[0])
 if len(sys.argv)>2:
  db.execute("UPDATE settings SET value=? WHERE name='execution_trust'", (sys.argv[2],))
`;
  const originalTrust = JSON.parse(execFileSync(python, ["-c", updateTrust, database], {encoding:"utf8"}));
  const applyTrustFixture = value => execFileSync(python, ["-c", updateTrust, database, JSON.stringify(value)]);
  const checkStatus = async (label, covered) => {
    await editor.fill("查看当前授权");
    await editor.press("Enter");
    const trust = page.getByRole("region", {name:"当前执行授权",exact:true});
    const scope = trust.getByRole("list",{name:"授权范围",exact:true});
    await scope.waitFor();
    await page.waitForFunction(({count}) => {
      const lists = [...document.querySelectorAll("[aria-label='授权范围']")].filter(el=>el.getClientRects().length);
      const current = lists.at(-1);
      return !!current && [...current.querySelectorAll("small")].filter(item=>item.textContent==="已授权").length===count;
    }, {count:covered});
    const state = trust.locator(".execution-trust-state");
    assert.equal(await state.innerText(), label, "摘要必须反映当前版本的有效授权，不能把旧版本写成全局授权");
    assert.equal(await scope.getByText("已授权",{exact:true}).count(),covered);
    assert.equal(await scope.getByText("未覆盖",{exact:true}).count(),4-covered);
    assert.equal(await trust.getByRole("button").count(),0,"查看授权不生成审批按钮");
  };
  const actions = calls.filter(call => call.method === "surface.act").length;
  try {
    await checkStatus("已全局授权",4);
    const stale = Object.fromEntries(Object.entries(originalTrust.granted).map(([name,version])=>[name,version-1]));
    applyTrustFixture({...originalTrust, granted:{...stale,files:originalTrust.granted.files}});
    await checkStatus("部分已授权",1);
    applyTrustFixture({...originalTrust, granted:stale});
    await checkStatus("未授权",0);
    assert.equal(calls.filter(call => call.method === "surface.act").length,actions);
  } finally {
    applyTrustFixture(originalTrust);
  }
  console.log("PASS C01 只读授权摘要与逐项当前版本一致：全量、部分及全旧版本");
  const externalDraft = "用系统浏览器打开 https://example.test/deferred?id=7";
  const nextDraft = "我正在编辑另一条尚未发送的指令";
  const restoreNative = async () => page.evaluate(() => window.__restoreExternalProbe());
  await page.evaluate(() => {
    const tauri = window.__TAURI_INTERNALS__;
    const original = tauri.invoke;
    window.__externalProbe = {urls:[], mode:"fail"};
    window.__restoreExternalProbe = () => { tauri.invoke = original; };
    tauri.invoke = (kind, args) => {
      if (kind !== "core_request" || args.request.method !== "browser.open") return original(kind,args);
      const probe = window.__externalProbe;
      probe.urls.push(args.request.params.url);
      const packet = {version:1,kind:"response",id:args.request.id,result:{}};
      const failure = () => Promise.reject(new Error("验收：系统浏览器未能打开"));
      if (probe.mode === "fail") return failure();
      if (probe.mode === "delay") return new Promise((_, reject) => {
        probe.reject = () => reject(new Error("验收：稍后打开失败"));
      });
      return Promise.resolve(packet);
    };
  });
  const modelCalls = () => calls.filter(call=>call.method==="chat.send").length;
  const beforeExternal = modelCalls();
  try {
    await editor.fill(externalDraft);
    await editor.press("Enter");
    await page.getByText("验收：系统浏览器未能打开",{exact:true}).waitFor();
    assert.equal(await editor.inputValue(), externalDraft, "系统浏览器打开失败后应恢复原指令");
    await page.evaluate(() => { window.__externalProbe.mode = "delay"; });
    await editor.press("Enter");
    await page.waitForFunction(() => typeof window.__externalProbe.reject === "function");
    await editor.fill(nextDraft);
    await page.evaluate(() => window.__externalProbe.reject());
    await page.getByText("验收：稍后打开失败",{exact:true}).waitFor();
    assert.equal(await editor.inputValue(), nextDraft,"较迟的失败不能盖掉新草稿");
    await page.evaluate(() => { window.__externalProbe.mode = "success"; });
    await editor.fill(externalDraft);
    await editor.press("Enter");
    assert.equal(await editor.inputValue(),"","成功交付后清空已提交指令");
    await page.evaluate(() => { window.__externalProbe.mode = "delay"; delete window.__externalProbe.reject; });
    await editor.fill(externalDraft);
    await editor.press("Enter");
    await page.waitForFunction(() => typeof window.__externalProbe.reject === "function");
    await page.evaluate(() => { window.__externalProbe.mode = "success"; });
    await editor.fill("在系统浏览器中打开 https://example.test/new");
    await editor.press("Enter");
    await page.evaluate(() => window.__externalProbe.reject());
    await page.getByText("验收：稍后打开失败",{exact:true}).waitFor();
    assert.equal(await editor.inputValue(),"","更晚完成的失败不能恢复已被新指令取代的原文");
    assert.deepEqual(await page.evaluate(() => window.__externalProbe.urls),
      [...Array(4).fill("https://example.test/deferred?id=7"),"https://example.test/new"], "每次明确提交只外开一次");
    assert.equal(modelCalls(),beforeExternal,"明确外开不消耗模型调用");
  } finally { await restoreNative(); }
  console.log("PASS 系统浏览器外开失败恢复原草稿，延迟失败保留新草稿，成功只发送一次");

}

module.exports = { businessShell };
