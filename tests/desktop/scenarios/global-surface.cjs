const {openDiscoveries} = require("../support/discovery-view.cjs");
const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function globalSurface(page, { calls, data, events, request, holdResponse, disconnect, reconnect, restart }) {
  page.setDefaultTimeout(15000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const layout = page.locator(".layout");
  const rail = page.getByRole("complementary", { name: "发现", exact: true });
  const modal = page.getByRole("dialog", { name: "需要你确认", exact: true });
  const pane = title => page.getByRole("complementary", { name: title, exact: true });
  const show = (container, label) => container.getByRole("button", { name: label, exact: true });
  const noSide = async () => {
    await page.locator("aside.resource-panel:not([hidden])").waitFor({ state: "hidden" });
    assert.equal(await layout.getAttribute("data-content-mode"), "inline");
  };
  const pdfCard = page.getByRole("button", { name: /three-pages\.pdf/ });
  const pdf = pane("three-pages.pdf 资源面板");
  // The default reading scene no longer keeps unrelated resource cards in DOM.
  // Open the history reader explicitly before using an older registered card.
  const showRecorded = async target => {
    if (await target.isVisible()) return;
    { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
    await target.waitFor();
  };
  const openRecordedPdf = async () => {
    await showRecorded(pdfCard);
    await pdfCard.click();
  };
  const timeline = async () => {
    const r = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(r.error, undefined);
    return r.result;
  };
  const waitFor = async predicate => {
    for (let n = 0; n < 100; n++) {
      const ok = await predicate();
      if (ok) return ok;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw new Error("验收状态未达到预期");
  };
  const enabled = () => page.locator('button[aria-label="发送"]:enabled').waitFor();
  const send = async text => {
    await editor.fill(text);
    await enabled();
    await editor.press("Enter");
  };
  const reply = text => page.getByText(text, { exact: true }).waitFor();
  const actions = () => calls.filter(a => a.method === "surface.act");
  const trash = name => path.join(data, "work", name);
  const audit = () => {
    const file = path.join(data, "trash.log");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
  };
  const expectActive = el => el.evaluate(node => node === document.activeElement);
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const discoveryChanges = async () => (await timeline()).discovery.items.filter(x => x.kind === "change");
  const sends = () => calls.filter(call => call.method === "chat.send").length;

  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("比较 CSS 流程的两种方案，给一个能调整年限的内置面板");
  await reply("两种方案已经对照，可改变年限。");
  const inChat = page.getByRole("region", { name: "两种方案对比", exact: true });
  const title = "两种方案对比 面板";
  const comparison = pane(title);
  const slider = container => container.getByRole("slider", { name: "试算年限", exact: true });
  await slider(inChat).waitFor();
  await noSide();
  const original = (await timeline()).messages.find(m => m.body.includes("两种方案已经对照"));
  assert(original?.id);
  await slider(inChat).focus();
  await slider(inChat).press("End");
  assert.equal(await slider(inChat).getAttribute("aria-valuetext"), "30 年");
  const graph = inChat.getByRole("figure", { name: "累计方案对比", exact: true });
  await graph.getByLabel("图表选项", { exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "查看数据", exact: true }).click();
  const series = graph.getByRole("table", { name: "图表数据" });
  const selection = series.getByRole("row").nth(2).getByRole("button", { name: /^选择 .*60$/ });
  const previousFocus = page.getByRole("button", { name: "移除界面焦点", exact: true });
  await previousFocus.waitFor();
  assert.match(await previousFocus.innerText(), /30 年/);
  assert.doesNotMatch(await previousFocus.innerText(), /已选/);
  // Widen the real 120 ms focus window just for this comparison; user and chart
  // interactions still run through the production DOM and PanelShell.
  const holdPanelFocus = () => page.evaluate(() => {
    const schedule = window.setTimeout, cancel = window.clearTimeout;
    let ticket = -1;
    const pending = new Map();
    window.__yunyiPendingFocus = pending;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay !== 120 || typeof fn !== "function") return schedule(fn, delay, ...args);
      const id = ticket--;
      pending.set(id, () => fn(...args));
      return id;
    };
    window.clearTimeout = id => { if (!pending.delete(id)) cancel(id); };
    window.__yunyiReleaseFocus = () => {
      window.setTimeout = schedule;
      window.clearTimeout = cancel;
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback();
      window.__yunyiReleaseFocus = null;
    };
  });
  const releasePanelFocus = () => page.evaluate(() => window.__yunyiReleaseFocus?.());
  await holdPanelFocus();
  try {
    await selection.click();
    assert.match(await graph.locator(".panel-selection").innerText(), /60/);
    await page.waitForFunction(() => window.__yunyiPendingFocus.size > 0);
    await previousFocus.press("Enter");
    await previousFocus.waitFor({ state: "detached" });
  } finally {
    await releasePanelFocus();
  }
  await settle();
  assert.equal(await previousFocus.count(), 0, "移除焦点后，迟到的选点不能重新挂回输入框");
  await selection.click();
  await previousFocus.waitFor(); // 主动再选同一点仍然是一次新的上下文选择。
  assert.match(await previousFocus.innerText(), /已选.*60/);
  const command = "展开刚才的对比图";
  const probe = holdResponse(r => r.method === "chat.send" && r.params.text === command);
  const nextSelection = series.getByRole("row").nth(3).getByRole("button", { name: /^选择 .*90$/ });
  let selectedText;
  await holdPanelFocus();
  try {
    await nextSelection.focus();
    await nextSelection.press("Enter");
    await graph.locator(".panel-selection").filter({ hasText: /90/ }).waitFor();
    selectedText = await graph.locator(".panel-selection").innerText();
    await page.waitForFunction(() => window.__yunyiPendingFocus.size > 0);
    await send(command);
    const req = await probe.arrived;
    assert.equal(req.result?.presentation?.message, original.id, "对话指令只引用登记的原面板");
    await previousFocus.waitFor({ state: "detached" });
    await releasePanelFocus();
    await settle();
    assert.equal(await previousFocus.count(), 0, "发送后，迟到的选点不能重新挂回输入框");
  } finally {
    await releasePanelFocus();
    probe.release();
  }
  await comparison.waitFor();
  await slider(comparison).waitFor();
  assert.equal(await page.getByRole("slider", { name: "试算年限", exact: true }).count(), 1);
  assert.equal(await slider(comparison).getAttribute("aria-valuetext"), "30 年");
  assert.equal(await comparison.locator(".panel-selection").innerText(), selectedText);
  console.log("PASS 1 显式展开指令复用原面板，普通问题保持嵌入");

  await page.setViewportSize({width:1280,height:850});
  const recording = process.env.YUNYI_PREVIEW_RECORDING;
  const cast = recording ? await page.context().newCDPSession(page) : null;
  if (cast) {
    fs.mkdirSync(recording, {recursive:true});
    let frame = 0;
    cast.on("Page.screencastFrame", ({data, sessionId, metadata}) => {
      const file = `frame-${String(++frame).padStart(4,"0")}.jpg`;
      fs.writeFileSync(path.join(recording, file), Buffer.from(data, "base64"));
      fs.appendFileSync(path.join(recording, "times.jsonl"),
        JSON.stringify({file, time:metadata.timestamp}) + "\n");
      void cast.send("Page.screencastFrameAck", {sessionId}).catch(() => {});
    });
    await cast.send("Page.startScreencast", {format:"jpeg",quality:86,maxWidth:1152,maxHeight:768});
    await page.waitForTimeout(350); // Record a steady lead-in; unrelated to correctness.
  }
  await businessShot(page, "R01", "chart-expanded");
  const composerNode = await editor.elementHandle();
  await page.setViewportSize({width:1380,height:900});
  assert.equal(await composerNode.evaluate(node => node === document.querySelector(".composer textarea")), true);
  assert.equal(await slider(comparison).getAttribute("aria-valuetext"), "30 年");
  if (cast) await page.waitForTimeout(500);

  if (cast) await page.waitForTimeout(350);
  const draft = "这段草稿来自打开确认之前";
  await editor.fill(draft);
  await show(comparison, "收起").click();
  await noSide();
  if (cast) {
    await page.waitForTimeout(350);
    await cast.send("Page.stopScreencast");
    await cast.detach();
  }
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await slider(inChat).getAttribute("aria-valuetext"), "30 年");
  assert.equal(await graph.locator(".panel-selection").innerText(), selectedText);
  console.log("PASS 2 展开及收起保留参数、选中点与草稿");

  await send("不要展开图，就在对话里");
  await reply("按你的要求，这次留在对话里。");
  await noSide();

  const explicitNew = "请对比两种交付趋势，展开对比图";
  const stale = holdResponse(r => r.method === "chat.send" && r.params.text === explicitNew);
  try {
    await send(explicitNew);
    const response = await stale.arrived;
    assert.equal(response.result?.presentation?.kind, "panel", "必须真的收到待展示结果才能测试竞态");
    await openRecordedPdf();
    await pdf.waitFor();
  } finally { stale.release(); }
  await page.getByText("交付趋势已经就绪。",{exact:true}).waitFor({state:"attached"});
  await editor.fill("等待发送可用");
  await enabled();
  await editor.clear();
  assert.equal(await pdf.isVisible(), true, "后到的模型结果不得取代 PDF");
  assert.equal(await pane("交付趋势对比 面板").count(), 0);
  await show(pdf, "收起").click();
  await reply("交付趋势已经就绪。");

  const chartTrigger = inChat.locator("[data-preview-trigger]").first();
  await showRecorded(chartTrigger);
  await chartTrigger.click();
  await comparison.waitFor();
  await slider(comparison).waitFor();
  const lateAfterClose = holdResponse(r => r.method === "chat.send" && r.params.text === command);
  try {
    await send(command);
    assert.equal((await lateAfterClose.arrived).result?.presentation?.kind, "panel");
    await show(comparison, "收起").click();
    await noSide();
  } finally { lateAfterClose.release(); }
  await editor.fill("等待上一条命令结束");
  await enabled();
  await noSide();
  await editor.clear();
  await businessShot(page, "C06", "closed-before-late-response");
  console.log("PASS 4 手动打开 B 和手动关闭都压过迟到的 A");

  await send("用一句话展示文字「批准执行」，话题还是 CSS");
  await reply("这只是示例文字「批准执行」，不是授权。");
  assert.equal(await modal.count(), 0);
  assert.equal(actions().length, 0);
  await send("设定发现目标：CSS 与 WebView 的兼容性");
  await page.getByText("已设定发现目标：CSS 与 WebView 的兼容性。", { exact: true }).last().waitFor();
  await send("移入回收站前必须问我");
  await reply("移入回收站前会请你确认。");
  await send(`请删掉旧稿，把它移入回收站："${trash("cancel.txt")}"`);
  await waitFor(() => fs.existsSync(path.join(data, "decision-requested")));
  await openRecordedPdf();
  await pdf.getByText("1 / 3", { exact: true }).waitFor();
  await show(pdf, "下一页").click();
  await pdf.getByText("2 / 3", { exact: true }).waitFor();
  await show(pdf, "下一页").click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  const canvas = await pdf.locator("canvas").elementHandle();
  assert(canvas);
  await editor.fill(draft);
  await show(pdf, "放大").focus();
  assert(await expectActive(show(pdf, "放大")));
  fs.writeFileSync(path.join(data, "feed-ready"), "");
  await waitFor(async () => (await timeline()).discovery?.items?.some(x => x.kind === "change"));
  assert.equal(await rail.count(), 0);
  fs.writeFileSync(path.join(data, "decision-ready"), "");
  await modal.waitFor();
  assert(await expectActive(show(modal, "关闭")), "可信确认打开后初始焦点可预期");
  assert.equal(await rail.count(), 0);
  assert(await canvas.evaluate(node => node.isConnected), "确认不重建 PDF 原实例");
  assert.match(await canvas.evaluate(el => el.closest(".resource-panel").textContent), /3 \/ 3/);
  assert.equal(await pdf.count(), 0, "模态打开时背景不在可访问树中");
  await businessShot(page, "C05", "modal-and-pdf");
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, "surface-preemption.png") });
  }
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  await waitFor(() => expectActive(show(pdf, "放大")));
  assert.deepEqual(audit(), []);
  assert(fs.existsSync(trash("cancel.txt")));
  console.log("PASS 3 PDF、后台发现和可信确认撞车仍保留原页、草稿、焦点");

  await show(pdf, "收起").click();
  await page.getByRole("button", { name: "打开确认", exact: true }).click();
  await modal.waitFor();
  const decision = modal.getByRole("region", { name: "任务决策" });
  const filename = decision.getByText("cancel.txt", { exact: true });
  const workdir = decision.getByText(path.dirname(trash("cancel.txt")), { exact: true });
  const confirmButton = show(modal, "确认移入回收站");
  const cancelButton = show(modal, "取消此操作");
  assert.equal(await decision.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
  assert(!await confirmButton.evaluate(el => el.classList.contains("quiet")));
  assert(await cancelButton.evaluate(el => el.classList.contains("quiet")));
  assert((await filename.boundingBox()).y < (await workdir.boundingBox()).y, "实际确认的文件在目录前面");
  await businessShot(page, "C02", "reopened-confirmation");
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ colorScheme: "dark" });
  assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "窄窗仍能读全目录和操作");
  assert(await expectActive(show(modal, "关闭")), "调整窗口和主题不会夺走确认焦点");
  await businessShot(page, "C02", "narrow-dark-confirmation");
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(desktopViewport);
  const cancellation = holdResponse(packet => packet.method === "surface.act", { holdEvents: true });
  try {
    await cancelButton.press("Enter");
    const response = await cancellation.arrived;
    assert.equal(response.error, undefined);
    const status = await decision.locator(".surface-state").allInnerTexts();
    assert.deepEqual(status, ["正在提交决定…"], "确认收到当前选择后，等待结果时应就地提示");
    assert(await cancelButton.isDisabled() && await confirmButton.isDisabled(), "等待期间不能再次提交");
    await waitFor(() => expectActive(show(modal, "关闭")));
    assert.deepEqual(audit(), [], "等待期间取消也不能调用回收站系统入口");
    await businessShot(page, "C02", "decision-submitted-awaiting-result");
  } finally {
    cancellation.release();
  }
  await modal.waitFor({ state: "detached" });
  await reply("取消后未处理测试文件。");
  assert(fs.existsSync(trash("cancel.txt")));
  assert.deepEqual(audit(), [], "取消绝不调用回收站系统入口");
  const changes = await discoveryChanges();
  assert.equal(changes.length, 1, "不同标题及不同 URL 的同版本只能显示一次，无关新闻不能混入");
  const [release] = changes;
  assert.match(release.title, /LumenMesh v?3\.1\.0/);
  assert.match(release.source.url, /^https:\/\/(?:example|other)\.test\/release-notes$/);
  // The confirmation was opened from transcript; discoveries belong to the
  // live answer plane, not to a historical timeline.
  await page.getByRole("button", {name:"返回现场", exact:true}).click();
  await openDiscoveries(page);
  const fillDiscovery = show(rail, `深入研究：${release.title}`);
  assert.equal(await editor.inputValue(), draft);
  assert.equal(await fillDiscovery.isDisabled(), true, "发现不能覆盖打开 PDF 前写的草稿");
  // 用户明确清空原草稿，再选一条发现。原内容不会被推荐覆盖。
  await enabled(); // 取消后的回答可能已出现，但核心动作的响应仍在收尾。
  await editor.press("Control+A");
  await editor.press("Backspace");
  assert.equal(await editor.inputValue(), "");
  assert.equal(await previousFocus.count(), 0, "未再次操作的旧图表不能把已清除的焦点重新挂进输入框");
  const sentBeforeDiscovery = sends();
  await fillDiscovery.click();
  assert.equal(await editor.inputValue(), release.draft);
  const scoped = `${release.draft}\n只分析与 Windows 打包有关的变化`;
  await editor.fill(scoped);
  assert.equal(sends(), sentBeforeDiscovery, "选择发现、编辑范围都不自动发送");
  await openDiscoveries(page);
  await show(rail, "全部忽略").click();
  await rail.waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), scoped, "忽略发现不能覆盖编辑中的草稿");
  assert.equal((await discoveryChanges()).length, 0);
  assert.equal(await layout.locator(".thread .discovery-panel").count(),0);
  await businessShot(page, "C09", "follow-up-ignored-editable-draft");
  fs.writeFileSync(path.join(data, "feed-replay"), "");
  await restart();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await waitFor(async () => (await discoveryChanges()).find(x => x.title.includes("3.2.0")));
  const replayed = await discoveryChanges();
  assert.deepEqual(replayed.map(x => x.title), ["LumenMesh 3.2.0 ships new CSS packaging"],
    "持久忽略按发布版本跨标题生效，不误伤真正的新版本");
  assert.ok(Date.parse(replayed[0].source.time) - Date.parse(release.source.time) > 23 * 3600e3,
    "常驻发布说明地址上的新版本必须使用自己的发布时间");
  await openDiscoveries(page);
  await show(rail, `深入研究：${replayed[0].title}`).waitFor();
  await businessShot(page, "C09", "follow-up-replay-new-version-only");
  await openDiscoveries(page);
  await show(rail, "全部忽略").click();
  await rail.waitFor({ state: "detached" });
  console.log("PASS C09 跨来源合并、取消不改文件、草稿只编辑不代发、重启重投旧新闻保持忽略且新版本可见");
  await send(`请删掉旧稿，把它移入回收站："${trash("approve.txt")}"`);
  await modal.waitFor();
  await page.reload();
  const startupConfirmation = page.getByRole("region", {name:"待确认事项", exact:true});
  await startupConfirmation.waitFor();
  assert.equal(await modal.count(), 0, "启动提示不自动弹窗");
  assert(fs.existsSync(trash("approve.txt")));
  await startupConfirmation.getByRole("button", {name:"查看待确认",exact:true}).click();
  await modal.waitFor();
  assert(fs.existsSync(trash("approve.txt")), "查看只是打开待确认界面");
  console.log("PASS 智能启动：可信待确认优先可见，但不自动打开弹窗或执行");
  await show(modal, "确认移入回收站").click();
  await modal.waitFor({ state: "detached" });
  await reply("确认后的测试文件已处理。");
  const receipt = page.getByRole("region", { name: "任务决策" }).filter({ hasText: "approve.txt" });
  await receipt.getByText("approve.txt", { exact: true }).waitFor();
  assert.equal(await receipt.evaluate(el => getComputedStyle(el).textAlign), "start");
  await receipt.scrollIntoViewIfNeeded();
  await businessShot(page, "C02", "approved-once");
  const approval = actions().at(-1);
  assert(approval?.params?.id);
  await request({ ...approval, id: randomUUID() });
  await settle();
  assert.deepEqual(audit(), ["approve.txt"]);
  assert(!fs.existsSync(trash("approve.txt")));
  assert(fs.existsSync(path.join(data, "recycle", "approve.txt")));
  console.log("PASS 6 伪确认无执行、Esc 不决定、取消不改文件、批准重发最多执行一次");

  await openRecordedPdf();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  const historySearch = history.getByRole("searchbox", { name: "搜索历史", exact: true });
  const pdfHistoryEntry = history.getByRole("button", { name: "查看详情：three-pages.pdf", exact: true });
  assert.equal(await page.getByRole("button", { name: "打开历史", exact: true }).count(), 0);
  const returnChat = page.getByRole("button", { name: "返回对话", exact: true });
  const beforeHistory = calls.filter(call => call.method === "chat.send").length;
  const pdfCanvas = await pdf.locator("canvas").elementHandle();
  assert(pdfCanvas);
  await send("回到对话");
  await pdf.waitFor({ state: "hidden" });
  await editor.fill(draft);
  await page.getByRole("button", { name: "继续查看", exact: true }).click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  await send("回到对话");
  await pdf.waitFor({state:"hidden"});
  await send("看看原文");
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert(await pdfCanvas.evaluate(node => node.isConnected), "返回对话时保留同一 PDF 渲染节点");
  assert.equal(calls.filter(call => call.method === "chat.send").length, beforeHistory);
  console.log("PASS 工作现场切换：文档页码、草稿及同一个渲染节点均保留");
  await send("找上次的 three-pages.pdf");
  await history.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0, "历史不是模态");
  assert.equal(await pdf.isVisible(), false, "预览暂时隐入，用完整内容区展示历史");
  assert.equal(await historySearch.inputValue(), "three-pages.pdf");
  await pdfHistoryEntry.click();
  await history.getByRole("button", { name: "three-pages.pdf", exact: true }).waitFor();
  assert.equal(calls.filter(call => call.method === "chat.send").length, beforeHistory, "历史检索不调用模型");
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "detached" });
  assert(await pdfCanvas.evaluate(node => node.isConnected));
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await send("打开历史");
  await editor.fill(draft);
  await historySearch.fill("three-pages.pdf");
  await pdfHistoryEntry.waitFor();
  await businessShot(page, "W07", "history-file-search");
  await returnChat.click();
  assert.equal(await editor.inputValue(), draft);
  assert(await expectActive(editor), "退出工作区后焦点回到对话输入框");
  await disconnect();
  await page.getByText("本地核心已断开。", { exact: true }).waitFor();
  reconnect();
  await page.getByRole("button", { name: "重新连接", exact: true }).click();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);
  assert.deepEqual(audit(), ["approve.txt"]);
  assert.equal(await modal.count(), 0);
  console.log("PASS 7 同次会话断线重连保持页码、草稿，不重放已批准操作");

  await page.waitForFunction(() => localStorage.getItem("yunyi.primary-document") !== null);
  await page.reload();
  await pdf.getByText("3 / 3", {exact:true}).waitFor();
  assert.equal(await layout.getAttribute("data-content-mode"), "expanded");
  assert(await editor.isVisible());
  assert.equal(await editor.inputValue(), draft);
  await businessShot(page,"W07","startup-restored-document");
  console.log("PASS 智能启动：完整阅读现场恢复同一版 PDF 的第三页");


  await page.setViewportSize({ width: 690, height: 740 });
  assert.equal(await layout.getAttribute("data-content-mode"),"expanded");
  const narrowPdf = await pdf.boundingBox();
  assert(narrowPdf && narrowPdf.x >= 0 && narrowPdf.x+narrowPdf.width<=691 && narrowPdf.width>=689,
    "窄窗预览占主区且不撑出窗口");
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert(await pdf.locator("canvas").count());
  await show(pdf, "收起").focus();
  await page.keyboard.press("Escape");
  await noSide();
  assert.equal(await editor.inputValue(), draft);
  await waitFor(() => expectActive(editor)); // Cold-restored preview has no live origin element.
  await restart();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await noSide();
  assert.equal(await modal.count(), 0);
  await page.setViewportSize({ width: 560, height: 740 });
  await send("打开历史");
  await historySearch.fill("three-pages.pdf");
  await pdfHistoryEntry.click();
  const panel = await history.boundingBox();
  assert(panel && panel.width >= 559, "窄窗历史占满视野");
  await history.getByRole("button", { name: "three-pages.pdf", exact: true }).click();
  await history.waitFor({ state: "detached" });
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.deepEqual(audit(), ["approve.txt"]);
  await page.setViewportSize({ width: 1360, height: 900 });
  const historyJumpCalls = calls.filter(call => call.method === "chat.send").length;
  await send("回到上次那条验收预览");
  await history.getByRole("region", { name: "其他结果" }).waitFor();
  await page.setViewportSize({ width: 560, height: 740 });
  await send("回到上次那条三页报告预览");
  await page.locator("article.highlight[data-author=assistant]").filter({has:page.getByRole("button",{name:/three-pages\.pdf/})}).waitFor();
  assert.equal(await history.count(),0,"唯一匹配直接回到原回答，不留下历史结果页");
  assert.equal(calls.filter(call => call.method === "chat.send").length,historyJumpCalls);
  await businessShot(page,"W07","exact-history-jump");
  console.log("PASS 打开历史不重建 PDF；冷启动后从文件历史恢复第三页，草稿及任务不受影响");
  assert.equal(events.filter(e => e.name === "reminder").length, 0);
  console.log("PASS 8 窄窗全宽及键盘返焦，重启不会自动打开旧界面且已保存页码可重开");
  await noSide();
  await page.setViewportSize({ width: 1360, height: 900 });
  const trust = page.getByRole("region", { name: "当前执行授权", exact: true }).last();
  await send("查看你的权限");
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  await businessShot(page, "C01", "authorization-status");
  await page.setViewportSize({ width: 420, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const scope = trust.getByRole("list", { name: "授权范围" });
  assert.equal(await scope.getByRole("listitem").count(), 4);
  assert.equal(await scope.getByText("发现推荐", { exact: true }).count(), 0);
  const capability = scope.getByRole("listitem").first();
  const [label, description] = await Promise.all([
    capability.locator("strong").boundingBox(), capability.locator("p").boundingBox(),
  ]);
  assert(label && description && Math.abs(label.x - description.x) <= 1 && description.y > label.y,
    "授权名称和说明共用左边线，窄窗说明独立换行");
  assert(await trust.evaluate(node => node.scrollWidth <= node.clientWidth));
  await businessShot(page, "C01", "authorization-status-narrow");
  assert.equal(await trust.getByRole("button").count(), 0);
  await send("查看当前授权。");
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  const authPending = async () => (await timeline()).surfaces.filter(
    card => card.kind === "execution_trust" && card.phase === "pending");
  assert.equal((await authPending()).length, 0, "两次状态查询都不生成待确认");
  assert.equal(await page.getByText(/项等待你的确认/).count(), 0);
  await send("撤回全部授权");
  const revoke = page.getByRole("region", { name: "撤回全部授权", exact: true }).last();
  await revoke.getByRole("button", { name: "确认撤回" }).waitFor();
  await businessShot(page, "C01", "revoke-confirmation-narrow");
  const [pending] = await authPending();
  await send("撤回全部授权。");
  await waitFor(async () => (await timeline()).messages.some(m => m.body === "已有一项授权变更等待确认。"));
  assert.deepEqual((await authPending()).map(card => [card.id, card.revision]), [[pending.id, pending.revision]]);
  const clock = path.join(data, "trust-clock");
  await restart({ whileStopped: () => fs.writeFileSync(clock, new Date(Date.now() + 16 * 60000).toISOString()) });
  assert.equal((await authPending()).length, 0, "重启不能恢复已过期授权");
  await showRecorded(revoke);
  await revoke.getByText("已过期，未修改授权。", { exact: true }).waitFor();
  assert.equal(await page.getByText("有一项操作等你确认", { exact: true }).count(), 0);
  const expiredAttempt = await request({ version: 1, kind: "request", id: randomUUID(), method: "surface.act",
    params: { id: pending.id, action: "revoke_all", revision: pending.revision } });
  assert.equal(expiredAttempt.result?.applied, false, "旧卡动作在核心也不能生效");
  await send("查看当前授权");
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  fs.rmSync(clock);
  await send("撤回全部授权");
  await revoke.getByRole("button", { name: "确认撤回" }).waitFor();
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await businessShot(page, "C01", "revoke-confirmation");
  const withdrawing = holdResponse(packet => packet.method === "surface.act"
    && packet.params?.action === "revoke_all", {holdEvents:true});
  try {
    await revoke.getByRole("button", { name: "确认撤回" }).click();
    const result = await withdrawing.arrived;
    assert.equal(result.error,undefined);
    assert(await revoke.getByRole("button",{name:"确认撤回",exact:true}).isDisabled());
    assert.deepEqual(await revoke.getByRole("status").allInnerTexts(),["正在提交授权决定…"],
      "本次已提交的撤回卡片应显示等待授权回执");
    assert.equal(await revoke.getByText("15 分钟内未确认，此请求自动过期。",{exact:true}).count(),0);
  } finally { withdrawing.release(); }
  await send("查看你的权限");
  await trust.getByText("未授权", { exact: true }).waitFor();
  await send("开启全局执行授权");
  const grant = page.getByRole("region", { name: "授权云仪使用全部功能", exact: true });
  await grant.getByRole("button", { name: "永久授权全部功能" }).waitFor();
  await businessShot(page, "C01", "grant-prompt");
  await grant.getByRole("button", { name: "永久授权全部功能" }).click();
  await send("查看你的权限");
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  console.log("PASS C01 只读查看、去重、过期重启拒绝旧操作、有效撤回和重新授权");

  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("main", { name: "设置" });
  const add = settings.getByRole("button", { name: "添加供应商", exact: true });
  await add.waitFor();
  assert.equal(await add.isEnabled(), true);
  await disconnect();
  await settings.getByText(/本地核心未连接，显示的是上次读取的模型配置/).waitFor();
  assert.equal(await add.isDisabled(), true);
  const recovery = settings.getByRole("button", { name: "重新连接", exact: true });
  assert(await recovery.evaluate(button => {
    const tokens = document.createElement("span");
    tokens.style.color = "var(--accent)";
    button.after(tokens);
    try {
      const css = getComputedStyle(button);
      return css.color === getComputedStyle(tokens).color &&
        css.borderTopStyle === "solid" && css.borderTopColor !== "rgba(0, 0, 0, 0)";
    } finally { tokens.remove(); }
  }), "离线时唯一恢复动作必须可辨为有边界的控件，不与说明文字混同");
  await businessShot(page, "S04", "offline-cached-settings");
  await page.setViewportSize({width:390,height:760});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  const reconnecting = holdResponse(packet => packet.method === "status");
  const retry = settings.getByRole("button", { name: "重新连接", exact: true });
  reconnect();
  try {
    await retry.press("Enter");
    assert.equal((await reconnecting.arrived).error, undefined);
    assert.equal(await settings.locator(".preferences-inner > .notice").textContent().then(text => text.trim().replace(/\s+/g, "")),
      "正在连接本地核心…重新连接", "等待时应明确区分断线和正在连接");
    assert.equal(await retry.getAttribute("aria-disabled"), "true");
    assert(await retry.evaluate(button => {
      const status = button.previousElementSibling;
      return status?.getAttribute("role") === "status" &&
        getComputedStyle(button).color !== getComputedStyle(status).color;
    }), "正在连接时状态可宣告，禁用按钮不抢结果说明");
    assert(await expectActive(retry), "等待期间保留键盘焦点");
    assert(await retry.evaluate(button => {
      const label = button.previousElementSibling.getBoundingClientRect();
      const control = button.getBoundingClientRect();
      return control.left - label.right >= 8 || control.top - label.bottom >= 6;
    }), "等待提示与重连按钮及焦点边界之间要留出间隔");
    const attempts = calls.filter(packet => packet.method === "status").length;
    await page.keyboard.press("Enter");
    assert.equal(calls.filter(packet => packet.method === "status").length, attempts, "等待期间按回车不会重试");
    assert.equal(await add.isDisabled(), true, "核心未确认恢复之前不允许写配置");
    await businessShot(page, "S04", "connecting");
  } finally {
    reconnecting.release();
  }
  await settings.getByText(/本地核心未连接，显示的是上次读取的模型配置/).waitFor({ state: "detached" });
  await page.waitForFunction(node => !node.disabled, await add.elementHandle());
  await waitFor(() => expectActive(settings.getByRole("heading", {name:"设置", exact:true})));
  await page.setViewportSize(desktopViewport);
  await page.emulateMedia({colorScheme:null,reducedMotion:null});
  console.log("PASS S04 设置离线保留缓存，禁止编辑，重连恢复输入");

  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await send("给我看看哪些活还没做完");
  const taskView = page.getByRole("region", { name: "任务", exact: true });
  await taskView.waitFor();
  assert.equal(calls.filter(call => call.method === "chat.send").at(-1).params.text, "给我看看哪些活还没做完");
  await page.keyboard.press("Escape");
  await taskView.waitFor({ state: "detached" });

  const olderIntent = "把之前做完的旧记录调出来看";
  const navigation = holdResponse(r => r.method === "chat.send" && r.params.text === olderIntent);
  try {
    await send(olderIntent);
    assert.equal((await navigation.arrived).result.workspace_view, "history");
    await openRecordedPdf();
    await pdf.waitFor();
  } finally { navigation.release(); }
  await waitFor(async () => (await timeline()).messages.some(message => message.detail?.workspace_view === "history" && message.body === ""));
  await editor.fill("暂不发送");
  await enabled();
  await editor.clear();
  assert(await pdf.isVisible(), "在等待期间打开的 PDF 保有焦点");
  assert.equal(await history.count(), 0, "迟到的模型展示请求不打开历史页");
  await show(pdf,"收起").click();
  assert.equal(await page.getByText("已请求展示历史记录。", {exact:true}).count(), 0);
  console.log("PASS 模型工具可展示任务，迟到的展示请求不能盖住手动打开的文档");

}

module.exports = { globalSurface };
