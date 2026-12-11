/** 首段真实入口验收。受控 HTTP 只提供模型回复，不注册 CEO 专用领域或绕过业务判断。 */
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { businessShot } = require("../support/business-evidence.cjs");
const { reviewDocuments, reviewStorageOriginal, reviewMapMaterials } = require("./ceo-documents.cjs");
const { reviewParallel } = require("./ceo-parallel.cjs");
const { reviewTimeWindows, reviewCurrencyUnits } = require("./ceo-time-windows.cjs");
const { reviewSuppliers } = require("./ceo-suppliers.cjs");

exports.ceoReview = async function ceoReview(page, { calls, data, events, request, restart, stageDocuments, ageTimeline, waitForCheckpoint, disconnect, reconnect, holdResponse }) {
  const record = (id, expected, observed, status = "pass") =>
    console.log("CEO_BROWSER " + JSON.stringify({ id, expected, observed, status }));
  page.setDefaultTimeout(10000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const discovery = page.getByRole("complementary", { name: "发现", exact: true });
  const ask = async (text) => { await editor.fill(text); await editor.press("Enter"); };
  const sent = () => calls.filter(call => call.method === "chat.send").length;
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const assertReduced = async (scope) => {
    const motion = await scope.evaluate(el => ({
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      active: el.getAnimations({ subtree: true }).filter(animation =>
        Number(animation.effect?.getComputedTiming().endTime ?? 0) > 1).length,
    }));
    assert.deepEqual(motion, { reduced: true, active: 0 });
  };
  const tasks = page.getByRole("region", { name: "数据分析工作空间" });
  const switchAppearance = async value => {
    const settings = page.getByRole("button", { name: "设置", exact: true });
    await settings.press("Enter");
    const preferences = page.getByRole("main", { name: "设置", exact: true });
    const appearance = preferences.getByRole("combobox", { name: "外观", exact: true });
    await appearance.selectOption(value);
    assert.equal(await page.locator("html").getAttribute("data-appearance"), value);
    await appearance.press("Escape");
    await preferences.waitFor({ state: "hidden" });
    await page.waitForFunction(el => document.activeElement === el, await settings.elementHandle());
  };
  const assertContrast = async (locator, focus = false) => {
    const result = await locator.evaluate((el, focus) => {
      const probe = document.createElement("canvas");
      probe.width = probe.height = 1;
      const context = probe.getContext("2d", { willReadFrequently: true });
      const rgba = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data];
      };
      const luminance = rgb => rgb.slice(0, 3).map(c => c / 255)
        .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
        .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
      const mix = (fg, bg) => fg.slice(0, 3).map((c, i) => (c * fg[3] + bg[i] * (255 - fg[3])) / 255);
      const style = getComputedStyle(el);
      const layers = [];
      for (let node = focus ? el.parentElement : el; node; node = node.parentElement) {
        layers.push(rgba(getComputedStyle(node).backgroundColor));
      }
      const bg = layers.reverse().reduce((below, top) => mix(top, below),
        getComputedStyle(document.documentElement).colorScheme === "dark" ? [0, 0, 0] : [255, 255, 255]);
      const fg = mix(rgba(focus ? style.outlineColor : style.color), bg);
      const a = luminance(fg), b = luminance(bg);
      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05),
        focused: el.matches(":focus-visible"), outline: style.outlineStyle, width: parseFloat(style.outlineWidth) };
    }, focus);
    assert(result.ratio >= (focus ? 3 : 4.5), JSON.stringify(result) + " 不足对比度");
    if (focus) assert(result.focused && result.outline !== "none" && result.width >= 1, JSON.stringify(result));
  };

  const rpc = async (method, params = {}) => {
    const result = await request({ version: 1, kind: "request", id: randomUUID(), method, params });
    assert.equal(result.error, undefined, JSON.stringify(result.error));
    return result.result;
  };
  await page.getByRole("heading", { name: "今天想做什么？", exact: true }).waitFor();
  assert(await editor.isVisible());
  assert.equal(await discovery.count(), 0);
  assert.equal(await tasks.count(), 0);
  assert.equal(sent(), 0);
  await businessShot(page, "A01", "ceo-clean-start");
  record(1, "新账号极简待命", "输入可用，无推荐和工作台，未发送请求");

  await ask("早上九点有安排吗？请关注 NOVAFLEET 的交付异常。");
  const ordinary = page.getByText("九点例会尚未开始。", { exact: true });
  await ordinary.waitFor();
  await page.reload();
  await ordinary.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert(await editor.isEnabled());
  record(2, "普通会话重开无弹窗抢占", "已保存答复重现，输入可用，没有弹窗");

  fs.writeFileSync(path.join(data, "feed-ready"), "");
  const headline = "NOVAFLEET 交付异常：北区 A 批次暂缓";
  const item = discovery.getByRole("button", { name: "填入问题：" + headline, exact: true });
  await item.waitFor();
  assert(fs.existsSync(path.join(data, "ceo-feed-1-read")));
  assert(fs.existsSync(path.join(data, "ceo-feed-2-read")));
  const signals = (await rpc("timeline")).discovery.items.filter(entry => entry.title === headline);
  assert.equal(signals.length, 1);
  assert.match(signals[0].source.url, /^https:\/\/(other|example)\.test\/dispatch-delay$/);
  const time = discovery.locator("time").first();
  await time.waitFor();
  assert.ok(Number.isFinite(Date.parse(await time.getAttribute("datetime"))));
  await discovery.getByText(signals[0].source.label, { exact: false }).first().waitFor();
  record(3, "交付异常含来源与有效时间", "合成 RSS 经过实际后台摄取并显示于发现栏");
  assert.equal(await item.count(), 1);
  record(4, "两个不同来源的相同异常只出现一次", "已收到两个不同 URL，后台与浏览器均只保留一条推荐");
  const sendsBefore = sent();
  await item.click();
  assert.match(await editor.inputValue(), /dispatch-delay/);
  assert.equal(sent(), sendsBefore, "发现卡只能填草稿");
  record(5, "点击只填入可编辑草稿", "输入框出现核实问题和来源，未发起对话请求");
  await editor.clear();
  await businessShot(page, "W01", "ceo-delivery-discovery");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ask("先给我看今天最重要的三件事");
  const waiting = page.locator(".reply-progress-label").filter({ hasText: "等待模型响应" });
  await waiting.waitFor();
  const dot = waiting.locator("[data-motion]");
  assert(await dot.isVisible(), "静止状态仍有可见等待标识");
  assert.equal(await dot.getAttribute("data-motion"), "static");
  await assertReduced(waiting);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(el => el.dataset.motion === "pulse", await dot.elementHandle());
  assert(await editor.isEnabled());
  record(6, "提交立即反馈，输入仍可用", "模型正文返回前看到等待状态，输入框可编辑");
  const releaseMorning = index => fs.writeFileSync(path.join(data, `ceo-morning-${index}`), "");
  const morningDraft = page.locator('article[data-author="assistant"][data-status="生成中"]');
  const deliverySection = page.getByRole("region", { name: "交付指标", exact: true });
  const scheduleSection = page.getByRole("region", { name: "晨间排程", exact: true });
  const first = page.getByText("晨报首要事项：今日交付计划 1000 台。", { exact: true });
  const appendixTail = page.getByText("晨报第 16 项：交付计划和异常批次需要分别核对。", { exact: true });
  releaseMorning(0);
  await morningDraft.getByText("晨报首要事项：今日交付计划 1000 台。", { exact: true }).waitFor();
  assert.equal(await deliverySection.count(), 0);
  assert.equal(await scheduleSection.count(), 0);
  const firstNode = await first.elementHandle();
  releaseMorning(1);
  const value = deliverySection.locator(".panel-metric-value");
  await value.waitFor();
  assert.match(await value.innerText(), /1[,.]?000/);
  assert.equal(await scheduleSection.count(), 0);
  assert(await firstNode.evaluate(node => node.isConnected), "指标先到不能卸载首段");
  const valueNode = await value.elementHandle();
  releaseMorning(2);
  const scheduleFirst = scheduleSection.getByRole("button", { name: /核对生产排程/ });
  await scheduleFirst.waitFor();
  assert.equal(await scheduleSection.getByRole("button", { name: /跟进异常批次/ }).count(), 0);
  await scheduleFirst.press("Enter");
  assert.equal(await scheduleFirst.getAttribute("aria-pressed"), "true");
  releaseMorning(3);
  await scheduleSection.getByRole("button", { name: /跟进异常批次/ }).waitFor();
  assert.equal(await appendixTail.count(), 0);
  assert.equal(await scheduleFirst.getAttribute("aria-pressed"), "true", "后到的数据不能重置已选条目");
  assert(await valueNode.evaluate(node => node.isConnected), "排程到达时仍是原指标节点");
  assert.doesNotMatch(await morningDraft.innerText(), /"component"|"layout"|"items"/);
  releaseMorning(4);
  await appendixTail.waitFor();
  releaseMorning(5);
  await page.locator('article[data-author="assistant"][data-status="完成"]').filter({has: first}).waitFor();
  assert.equal(await scheduleFirst.getAttribute("aria-pressed"), "true", "完成时保留先前操作");
  await firstNode.dispose();
  await valueNode.dispose();
  record(7, "结论先可读，指标与排程分段到达且可立即操作",
    "真实核心走本地 HTTP 分帧；先正文，后独立指标和排程，未完成条目不提前出现，排程可用且操作状态跨增量和完成保留");

  await ask("把已有早报整理成可查看的本地网页");
  const brief = page.getByRole("button", { name: /delivery-brief\.html/ });
  await brief.waitFor();
  const briefReply = page.locator('article[data-author="assistant"][data-status="完成"]').filter({ has: brief });
  await briefReply.getByText("交付摘要已生成，是模拟资料。", { exact: true }).waitFor();
  const process = page.getByRole("button", { name: "执行过程", exact: true }).last();
  await process.click();
  const steps = page.locator(".run-steps li");
  await steps.first().waitFor();
  const lastRunEvent = events.filter(packet => packet.name === "surface.updated"
    && packet.data?.surface?.kind === "run").at(-1);
  assert(lastRunEvent, "process view must have emitted a real surface event");
  const visibleSteps = await steps.count();
  await page.evaluate(event => {
    window.__deliveryDispatch(event);
    window.__deliveryDispatch(event);
  }, lastRunEvent);
  assert.equal(await steps.count(), visibleSteps);
  assert.equal(await page.getByRole("button", { name: "执行过程", exact: true }).count(), 1);
  record(104, "相同执行状态重投不重复渲染", "实际核心的同一进度事件重放两次，单个运行卡和步骤数不膨胀");
  assert.deepEqual(await steps.locator(".run-step-title span").allTextContents(),
    ["搜索对话历史", "生成网页", "生成网页"]);
  assert.deepEqual(await steps.locator(".run-step-title small").allTextContents(), ["执行失败"]);
  assert.equal(await steps.nth(1).locator(".run-step-title small").innerText(), "执行失败");
  assert.equal(await steps.nth(2).locator(".run-step-summary").innerText(), "网页已保存，可在回答中打开。");
  assert.equal(await briefReply.getByRole("button", { name: /never-saved-brief/ }).count(), 0);
  assert.doesNotMatch(await steps.allInnerTexts().then(rows => rows.join("\n")),
    /search_history|create_web_artifact|never-saved-brief|resource:|\{"/);
  record(8, "执行过程如实展示多工具、失败与恢复，不露原始协议",
    "同一回答先查历史，再生成空网页失败，随后成功保存；步骤按实际顺序显示，失败不生成入口、参数不外露");
  await process.click();
  await steps.first().waitFor({ state: "hidden" });
  // Test an interior reading anchor, not the tail clamp when there is no content below the trigger.
  await ask("补充核对各批次的档案说明");
  const appendix = page.locator('article[data-author="assistant"][data-status="完成"]')
    .getByText(/附录第 12 条/);
  await appendix.waitFor();
  await process.evaluate(el => el.scrollIntoView({block: "center", behavior: "instant"}));
  await process.click();
  await steps.first().waitFor();
  await process.scrollIntoViewIfNeeded();
  const top = (await process.boundingBox()).y;
  await process.click();
  await steps.first().waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelectorAll(".run-steps li").length === 0);
  const endTop = (await process.boundingBox()).y;
  assert.ok(Math.abs(top - endTop) <= 4, `折叠后触发位置偏移 ${endTop - top}px`);
  await appendix.waitFor({state: "attached"});
  await page.emulateMedia({ reducedMotion: "reduce" });
  const duration = await process.locator("svg").evaluate(el => getComputedStyle(el).transitionDuration);
  assert(Number.parseFloat(duration) <= 0.001, "reduced motion transition must be effectively disabled");
  await process.press("Enter");
  await steps.first().waitFor();
  await assertReduced(process);
  await process.press("Escape");
  assert(await process.evaluate(el => el === document.activeElement));
  await steps.first().waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  record(9, "折叠不跳到另一段消息", "长晨报后同一折叠触发位置偏移不超过 4px");
  const layout = page.locator(".layout");
  assert.equal(await layout.getAttribute("data-discovery-visible"), "true");
  await discovery.getByRole("button", { name: "全部忽略", exact: true }).click();
  await discovery.waitFor({ state: "hidden" });
  assert.equal(await layout.getAttribute("data-discovery-visible"), null);
  const pane = page.locator("#chat-pane");
  const paneBounds = await pane.boundingBox(), layoutBounds = await layout.boundingBox();
  assert(paneBounds && layoutBounds && Math.abs(paneBounds.x - layoutBounds.x) <= 1);
  record(117, "清空后不会留出空白侧栏", "点击全部忽略，实际布局复位并取消发现栏状态");
  await page.reload();
  await first.waitFor();
  assert.equal(await discovery.count(), 0, "重载不能重新显示已忽略发现");
  record(10, "全部忽略后发现栏消失", "收起并重载，布局不再保留已忽略的发现");

  const files = page.locator('input[type=file][accept*="csv"]');
  async function upload(name, text, prompt) {
    await files.setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
    await page.getByRole("button", { name: "移除 " + name, exact: true }).waitFor();
    await ask(prompt);
  }
  const original = "factory,reported,hold,plan,project_id,batch_id\nA,540,0,560,NOVAFLEET,A-960\nB,420,0,440,NOVAFLEET,B-480\n";
  await upload("今日交付.csv", original, "打开今日交付，读取这份 CSV，显示按工厂的计划与实绩。");
  const summary = tasks.locator(".structured-summary");
  await summary.getByText(/原始视图，尚未汇总/).waitFor();
  assert(await editor.isVisible());
  const req = calls.findLast(call => call.method === "chat.send");
  assert.equal(req.params.structured_files[0].name, "今日交付.csv");
  const snapshot = async (version) => (await rpc("structured.get", { id, ...(version ? { version } : {}) })).structuredAnalyses[0];
  const id = (await rpc("timeline")).structuredAnalyses[0].id;
  const table = tasks.getByRole("table", { name: "分析结果" });
  assert.equal((await snapshot()).domain, "csv");
  const rawA = tasks.getByRole("region", { name: "分析结果", exact: true }).locator("[data-slot=disclosure]").filter({ hasText: "CSV 第 2 行 · factory：A" });
  await rawA.locator(".disclosure-trigger").press("Enter");
  await rawA.getByText("540", { exact: true }).waitFor();
  await rawA.getByText("A-960", { exact: true }).waitFor();
  await rawA.locator(".disclosure-trigger").press("Enter");
  record(11, "通用 CSV 进入交付工作台", "上传 UI 到真实核心，直接显示可核对原始数据，输入不消失");

  const objective = page.locator(".workspace-objective");
  await objective.getByRole("button").click();
  await page.locator(".workspace-objective-detail").getByText(/打开今日交付，读取这份 CSV/).waitFor();
  await page.locator(".workspace-objective-detail").getByText("第 1 版", { exact: true }).waitFor();
  assert.equal(await page.locator(".workspace-objective-detail").getByText("记录时间范围（UTC）", { exact: true }).count(), 0, "无时间列不能把「今日」或上传时间当作数据日期");
  await objective.getByRole("button").click();
  const controls = tasks.locator(".structured-csv-controls");
  await controls.locator(".disclosure-trigger").click();
  await controls.getByLabel("汇总数值列").selectOption("reported");
  await controls.getByLabel("按列分组").selectOption("factory");
  await controls.getByLabel("逐行减去").selectOption("hold");
  await controls.getByLabel("对照列").selectOption("plan");
  await controls.getByRole("button", { name: "应用", exact: true }).click();
  const morning = /合计：960 · plan合计：1000 · 比值：96%/;
  await summary.getByText(morning).waitFor();
  const morningVersion = (await snapshot()).version;
  await table.getByRole("row", { name: /A.*540/ }).waitFor();
  await table.getByRole("row", { name: /B.*420/ }).waitFor();
  await tasks.getByRole("figure", { name: "分组汇总", exact: true }).locator(".common-chart svg, .plot canvas, .plot svg").first().waitFor();
  record(13, "从原始数据得到 960 / 1000 和 96%", "核心汇总和对照值呈现在工作台");
  record(14, "A 厂 540、B 厂 420，与早报合计一致", "二维柱图正常绘出，按厂表格分别 540、420");
  const evidence = page.getByRole("complementary", { name: "分析依据", exact: true });
  const themeFigure = tasks.getByRole("figure", { name: "分组汇总", exact: true });
  const applied = controls.getByRole("button", { name: "应用", exact: true });
  const testWorkbenchTheme = async () => {
    await table.getByRole("rowheader", { name: "A", exact: true }).waitFor();
    await assertContrast(table.getByRole("columnheader").first());
    await assertContrast(summary.getByText(morning));
    assert(await applied.isDisabled(), "没有改动的筛选不能重复提交");
    const field = controls.getByLabel("对照列");
    await field.press("Shift");
    await assertContrast(field, true);
    const menu = themeFigure.locator('button[aria-haspopup=menu][aria-label="图表选项"]');
    await menu.press("Shift");
    await assertContrast(menu, true);
    await menu.press("ArrowDown");
    const dataButton = themeFigure.page().getByRole("menuitemcheckbox",{name:"数据", exact: true });
    await assertContrast(dataButton);
    await dataButton.press("Escape");
    await page.waitForFunction(el => el === document.activeElement && el.getAttribute("aria-expanded") === "false",
      await menu.elementHandle());
  };
  const plotSignature = async () => themeFigure.evaluate(el => {
    const canvas = el.querySelector(".plot canvas");
    if (!canvas) return [...el.querySelectorAll(".common-chart svg [fill], .plot svg [fill]")].map(n => getComputedStyle(n).fill).join("|");
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    const hues = new Set();
    for (let i = 0; i < data.length; i += 4)
      if (data[i+3] > 240 && data[i+2] - data[i] > 30) hues.add(data.slice(i, i+3).join(","));
    return [...hues].sort().join("|");
  });
  await switchAppearance("light");
  await testWorkbenchTheme();
  const lightPlot = await plotSignature();
  assert(lightPlot.length > 0, "取到实际图形颜色而不是仅比较 CSS 变量");
  await switchAppearance("dark");
  await testWorkbenchTheme();
  const darkPlot = await plotSignature();
  assert(darkPlot.length > 0 && darkPlot !== lightPlot, "同一图表外观切换后必须确实重绘");
  assert.equal((await snapshot()).version, morningVersion);
  await businessShot(page, "W04", "ceo-theme-workbench-dark");
  await switchAppearance("system");
  await table.getByRole("row", { name: /A.*540/ }).getByRole("button", { name: "核对", exact: true }).click();
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  assert(await tasks.isVisible());
  record(15, "按行打开右侧来源而不盖住中央图表", "右侧定位原始文件第 2 行，中央仍显示原任务");
  // Same selection pipeline for explicit controls and natural-language filters.
  await controls.getByLabel("筛选列").selectOption("factory");
  await controls.getByLabel("等于", { exact: true }).fill("A");
  await controls.getByRole("button", { name: "应用", exact: true }).click();
  await summary.getByText(/合计：540/).waitFor();
  assert.equal(await table.getByRole("rowheader", { name: "B", exact: true }).count(), 0);
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  record(17, "按控件筛 A 厂，来源与 540 同步", "同任务仍挂右侧；B 厂从表格消失");
  await ask("筛选 factory=B");
  await summary.getByText(/合计：420/).waitFor();
  assert.equal(await controls.getByLabel("等于", { exact: true }).inputValue(), "B");
  await evidence.getByText("CSV 第 3 行", { exact: false }).first().waitFor();
  assert.equal(await evidence.getByText("CSV 第 2 行", { exact: false }).count(), 0);
  record(18, "对话换 B 厂，同步到控件、数值与依据", "控件值 B、合计 420，核对定位第 3 行");
  await ask("清除筛选");
  await summary.getByText(morning).waitFor();
  await table.getByRole("rowheader", { name: "A", exact: true }).waitFor();
  record(19, "清除筛选回到 960 并保留汇总口径", "两厂再次出现，未重建任务");
  await ask("筛选 factory=不存在");
  await summary.getByText(/没有匹配的记录/).waitFor();
  assert.equal(await table.count(), 0);
  record(20, "无匹配不得显示为真实零", "界面明确显示无匹配，无零值汇总");
  await ask("清除筛选");
  await summary.getByText(morning).waitFor();

  const figure = tasks.getByRole("figure", { name: "分组汇总", exact: true });
  await figure.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await figure.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).click();
  await figure.getByRole("button", { name: /选择 A · .*540/ }).press("Enter");
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  await figure.locator('button[aria-haspopup=menu][aria-label="图表选项"]').click();
  await figure.page().getByRole("menuitemcheckbox",{name:"数据", exact: true }).click();
  record(21, "图表数字可通过键盘定位原始行", "从图表数据读数选 A=540，右侧定位 CSV 第 2 行");

  const divider = page.getByRole("separator", { name: "调整对话与预览宽度", exact: true });
  const start = await divider.boundingBox();
  assert(start);
  await page.mouse.move(start.x + start.width / 2, start.y + 52);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 70, start.y + 52, { steps: 5 });
  await page.mouse.up();
  const resized = await divider.boundingBox();
  assert(resized && resized.x > start.x + 40);
  assert(await summary.isVisible());
  assert(await evidence.isVisible());
  assert(await fit());
  record(112, "拖动分隔线后中央和右侧仍可读", "实际鼠标拖动改变分栏，工作台与原始依据可见，页面宽度正常");
  await divider.dblclick();
  const turnToolbar = page.locator(".toolbar");

  await table.getByRole("row", { name: /A.*540/ }).getByRole("button", { name: "核对", exact: true }).click();
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  await editor.fill("先检查 A 批次，暂不发送");
  await turnToolbar.getByRole("button", { name: "返回对话", exact: true }).click();
  await tasks.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "先检查 A 批次，暂不发送");
  record(61, "交付现场选中行，保留未发送草稿", "从 A 行证据返回对话，未发送的草稿原样保留");
  await turnToolbar.getByRole("button", { name: "继续工作", exact: true }).waitFor();
  record(62, "回到聊天时保留可恢复的工作现场", "中央工作空间隐藏但继续工作可用，任务版本未改变");
  await turnToolbar.getByRole("button", { name: "继续工作", exact: true }).click();
  await summary.getByText(morning).waitFor();
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  assert.equal(await editor.inputValue(), "先检查 A 批次，暂不发送");
  assert.equal((await snapshot()).id, id);
  await editor.clear();
  record(65, "继续回到同一任务及选中证据、草稿", "A 行证据、960 汇总和任务 ID 保持，草稿未丢");

  const { docB, pdf, pdfClose, preview, documents } = await reviewDocuments(page, {
    calls, data, rpc, editor, ask, record, tasks, summary, morning, brief, restart, stageDocuments, switchAppearance, assertContrast,
  });

  const { questionIn, stream } = await reviewParallel(page, {
    data, calls, events, ask, record, rpc, docB, pdf, pdfClose, summary, morning, snapshot, id, disconnect, reconnect,
  });

  const reminders = tasks.getByRole("complementary", { name: "相关提醒", exact: true });
  assert.equal(await reminders.count(), 0, "只写了相似标题的普通 RSS 不得自动绑定");
  const beforeReminder = await snapshot();
  const sendsBeforeReminder = sent();
  fs.writeFileSync(path.join(data, "ceo-batch-feed"), "");
  // Refresh the authenticated background worker like reopening the app. All
  // candidate signals still go through RSS parsing, SQLite and timeline.
  await restart();
  await summary.getByText(morning).waitFor();
  const matched = reminders.getByRole("link", { name: "NOVAFLEET 交付异常：北区 A 批次待核对", exact: true });
  await matched.waitFor();
  assert.equal(await reminders.getByRole("link").count(), 1);
  assert.equal(await matched.getAttribute("href"), "https://example.test/north-a");
  await reminders.getByText(/NOVAFLEET \/ A-960.*官方博客/).waitFor();
  assert.ok(Number.isFinite(Date.parse(await reminders.locator("time").getAttribute("datetime"))));
  const {batchReminders, ...afterReminder} = await snapshot();
  assert.deepEqual(batchReminders.map(({projectId, batchId}) => [projectId, batchId]), [["NOVAFLEET", "A-960"]]);
  assert.deepEqual(afterReminder, beforeReminder, "入库提醒不能改当前工作台版本、数据、依据或导出引用");
  assert.equal(sent(), sendsBeforeReminder, "提醒不自动发送任务");
  assert.equal(await page.getByRole("dialog").count(), 0, "提醒不应弹窗抢占");
  assert.equal((await snapshot(beforeReminder.version)).batchReminders, undefined, "实时提醒不改写旧快照");
  await themeFigure.locator(".common-chart svg, .plot canvas, .plot svg").first().waitFor();
  await assertContrast(matched);
  await matched.press("Shift");
  await assertContrast(matched, true);
  await businessShot(page, "W04", "ceo-batch-reminder-read-only");

  const corrected = original.replace("540,0,560", "540,40,560");
  await table.getByRole("row", { name: /A.*540/ }).getByRole("button", { name: "核对", exact: true }).click();
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  const oldRevision = (await snapshot()).version;
  const hold = path.join(data, "ceo-hold-csv");
  fs.writeFileSync(hold, "");
  try {
    await upload("今日交付.csv", corrected, "更新 CSV");
    const rail = page.getByRole("complementary", { name: "任务进度", exact: true });
    await rail.locator(`[data-task-key="structured-${id}"]`).getByText(`第 ${oldRevision + 1} 版 · 正在核对材料`).waitFor();
    assert.equal(await tasks.getAttribute("data-task-version"), String(oldRevision + 1));
    assert.equal(await evidence.getByRole("region", { name: "当前分析依据" }).getAttribute("data-task-version"), String(oldRevision + 1));
    record(16, "进度与工作台属于同一任务、同一版", "左边任务条显示同 ID、同新版号，不显示旧任务进度");
    record(77, "修订中左进度、中任务、右依据同步", "真实核心处理新快照期间，三个区域同时绑定新版");
    const historical = tasks.getByRole("region", { name: "上一次完成的结果", exact: true });
    await historical.getByText(`上次结果 · 第 ${oldRevision} 版`, { exact: true }).waitFor();
    await historical.getByText(morning).waitFor();
    record(73, "处理新版时旧数字仍可辨别为旧版", "加载中显示上一版 960、独立标旧版号；不冒充新结果");
    const evidenceSource = evidence.locator(".disclosure-trigger").first();
    const status = tasks.getByRole("status").filter({ hasText: "正在读取本版来源" });
    await status.waitFor();
    assert.equal(await tasks.getByText("正在核对材料…", { exact: true }).count(), 0);
    const verifyColumns = async () => {
      const boxes = await Promise.all([rail.boundingBox(), tasks.boundingBox(), evidence.boundingBox()]);
      assert(boxes.every(box => box && box.width > 160 && box.width < 1000));
      const [left, center, right] = boxes;
      assert(left.x + left.width <= center.x && center.x + center.width <= right.x);
      assert(center.width > right.width && right.width > left.width, "结果为主、依据其次、进度最轻");
      assert(right.width >= 359 && await fit(), "原始依据依然可读，页面不横溢");
    };
    await verifyColumns();
    await businessShot(page, "W04", "ceo-three-column-pending");
    const beforeKeyboard = Number(await divider.getAttribute("aria-valuenow"));
    await divider.press("ArrowLeft");
    assert(Number(await divider.getAttribute("aria-valuenow")) < beforeKeyboard);
    await divider.press("ArrowRight");
    assert.equal(Number(await divider.getAttribute("aria-valuenow")), beforeKeyboard);
    await evidenceSource.press("Enter");
    assert.equal(await evidenceSource.locator("xpath=..").getAttribute("data-state"), "open");
    assert(await evidenceSource.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
    await historical.getByText(morning).waitFor();
    await status.waitFor();
    assert.match(await evidenceSource.textContent(), /SHA-256 [a-f0-9]{12}$/);
    await page.setViewportSize({ width: 1200, height: 900 });
    await verifyColumns();
    await businessShot(page, "W04", "ceo-three-column-keyboard");
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await evidenceSource.press("Enter");
    assert.equal(await evidenceSource.locator("xpath=..").getAttribute("data-state"), "closed");
    await evidenceSource.press("Enter");
    assert.equal(await evidenceSource.locator("xpath=..").getAttribute("data-state"), "open");
    await assertReduced(evidence);
    await status.waitFor();
    await businessShot(page, "W04", "ceo-three-column-dark");
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1360, height: 900 });
    record(111, "宽窗以中央结果为主，进度和依据独立但不抢占",
      "1360/1200 双宽度验证：中央最宽、右侧仍可读、无横向溢出；键盘调整后可就近展开依据，焦点可见且当前状态与旧结果未丢");
    await turnToolbar.getByRole("button", { name: "返回对话", exact: true }).click();
    await tasks.waitFor({ state: "hidden" });
  } finally {
    fs.rmSync(hold, { force: true });
  }
  const correctedSummary = /合计：920 · plan合计：1000 · 比值：92%/;
  let settled = false;
  for (let poll = 0; poll < 80; poll++) {
    const active = await snapshot();
    if (active.status === "complete" && correctedSummary.test(active.summary)) {
      settled = true;
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 55));
  }
  assert(settled, "calculation must finish while reading conversation");
  await ordinary.waitFor();
  assert(!(await tasks.isVisible()));
  record(64, "后台完成不打断已切走的阅读现场", "修订后台算出 920，当前仍在普通对话，未被强行打开工作台");
  await turnToolbar.getByRole("button", { name: "继续工作", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  await evidence.locator("[data-slot=disclosure]").filter({ hasText: "CSV 第 2 行" }).locator(".disclosure-trigger").click();
  await evidence.getByText(/hold：40/).waitFor();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const proof = evidence.locator("[data-slot=disclosure][data-state=open]").filter({ hasText: "CSV 第 2 行" });
  await proof.evaluate(el => {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press("Control+c");
  await editor.focus();
  await editor.press("Control+v");
  assert.match(await editor.inputValue(), /今日交付\.csv[\s\S]*第 2 行[\s\S]*hold：40/);
  await editor.clear();
  record(30, "选中证据后可把原始行和来源一起粘贴", "真实浏览器剪贴板保留文件名、行号与暂缓 40");
  record(75, "修订结果和暂缓原始数值同版可查", "中央 920，右侧该 CSV 行同时显示 hold=40，未把这笔数混作结果");
  const delayed = path.join(data, "ceo-hold-old-csv");
  fs.writeFileSync(delayed, "");
  let lateVersion;
  const waitMarker = async name => {
    for (let i = 0; i < 250; i++) {
      if (fs.existsSync(path.join(data, name))) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error("未收到计算标记：" + name);
  };
  try {
    await upload("旧版重算.csv", original, "更新 CSV");
    await waitMarker("ceo-old-csv-started");
    lateVersion = (await snapshot()).version;
    assert.equal((await snapshot()).status, "loading");
    await upload("今日交付.csv", corrected, "更新 CSV");
    await summary.getByText(correctedSummary).waitFor();
    assert.equal((await snapshot()).version, lateVersion + 1);
  } finally {
    fs.rmSync(delayed, { force: true });
  }
  await waitMarker("ceo-old-csv-finished");
  const revised = await snapshot();
  assert.equal(revised.version, lateVersion + 1);
  assert.match(revised.summary, correctedSummary);
  assert.match((await snapshot(lateVersion)).summary, /替代/);
  assert.equal(await tasks.getAttribute("data-task-version"), String(revised.version));
  record(78, "960 旧版计算后完成也不覆盖 920", "真实并行计算故意让旧文件最后返回；核心判该版为被替代，界面维持新版");
  assert.equal(revised.id, id);
  assert.equal(revised.rows[0].values.value, "500");
  assert.equal(revised.rows[1].values.value, "420");
  assert.equal(revised.evidence[0].sha256, createHash("sha256").update(corrected).digest("hex"));
  const older = await snapshot(morningVersion);
  assert.match(older.summary, morning);
  assert.equal(older.evidence[0].sha256, createHash("sha256").update(original).digest("hex"));
  record(74, "同一任务更新来源后得到 A500、B420、920/1000、92%", "前端及真实核心一致，旧版 960 和原文件哈希保留");
  await matched.waitFor();
  assert.equal(await matched.getAttribute("href"), "https://example.test/north-a");
  assert.equal(revised.batchReminders.length, 1);
  record(71, "外部提醒按项目和批次精确关联，分析原件仍须用户明确更新",
    "实际 RSS 只关联 NOVAFLEET / A-960，异项目、异批次、大小写不同、仅标题同名或字段歧义均不绑定；入库前后分析快照一致，用户上传 hold=40 后才更新为 920。");
  await upload("不兼容.csv", "x,y\n1,2\n", "更新 CSV");
  await page.getByText(/当前 CSV 没有所选列/).waitFor();
  assert.equal((await snapshot()).version, revised.version, "无效修订不能覆盖有效版本");
  await page.getByRole("button", { name: "移除 不兼容.csv", exact: true }).click();
  await editor.clear();
  const link = tasks.getByRole("link", { name: "下载分析与建议", exact: true });
  const [saved] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const exported = JSON.parse(fs.readFileSync(await saved.path(), "utf-8"));
  assert.equal(exported.version, revised.version);
  assert.equal(exported.batchReminders, undefined, "实时提醒不能进入业务导出");
  assert.equal(exported.state.batchRefs, undefined, "内部关联索引不能进入业务导出");
  assert.deepEqual(exported.rows, revised.rows);
  assert.deepEqual(exported.evidence, revised.evidence);
  assert.match(exported.summary, correctedSummary);
  const [copyExport] = await Promise.all([page.waitForEvent("download"), link.click()]);
  assert.equal(copyExport.suggestedFilename(), saved.suggestedFilename());
  assert.notEqual(await copyExport.path(), await saved.path());
  assert.deepEqual(JSON.parse(fs.readFileSync(await copyExport.path(), "utf-8")), exported);
  record(97, "同名二次导出互不覆盖", "Chromium 下载保留两个独立文件，名称和内容相同；原生下载路径未验", "partial");
  record(96, "导出与当前版本、结果、证据一致", "实际下载并解析 JSON，再逐项比对");
  await page.getByRole("button", { name: "关闭提示", exact: true }).click();
  await controls.locator(".disclosure-trigger").click();
  await tasks.getByRole("heading", { name: "CSV 工作台", exact: true }).scrollIntoViewIfNeeded();
  await businessShot(page, "W04", "ceo-csv-dual-column");
  await page.setViewportSize({ width: 420, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  assert(await fit());
  assert(await editor.isVisible());
  const compact = tasks.getByRole("region", { name: "分析结果", exact: true });
  await compact.locator(".disclosure-trigger").filter({ hasText: "factory：A" }).click();
  await compact.getByText("500", { exact: true }).waitFor();
  await compact.getByRole("button", { name: "核对", exact: true }).click();
  await tasks.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  assert(await fit(), "row and evidence disclosures must not create a horizontal page scrollbar");
  const scrollOwners = await compact.evaluate(el => {
    const ancestors = [];
    for (let node = el; node; node = node.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 2)
        ancestors.push(node.className);
    }
    return ancestors;
  });
  assert.equal(scrollOwners.length, 1, `expected one vertical scroll owner: ${scrollOwners.join(", ")}`);
  record(114, "窄窗同一区域只保留一条纵向滚动", "展开行和内联证据后，只存在一个有实际滚动范围的纵向容器");
  record(113, "窄窗可查看交付全部关键字段和证据且不横拖",
    "420px 深色使用可展开记录：A=500、原始第 2 行、输入可达，无页面横向溢出");
  await businessShot(page, "W05", "ceo-csv-narrow-dark");
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await restart();
  await summary.getByText(correctedSummary).waitFor();
  assert.equal((await snapshot()).version, revised.version);
  assert.match((await snapshot(morningVersion)).summary, morning);
  record(110, "重启后恢复 920 且仍可只读 960 旧版", "重启实际核心后恢复同一任务；旧版与新版独立");
  await ask("打开历史");
  const auditHistory = page.getByRole("region", { name: "历史记录", exact: true });
  const historySearch = auditHistory.getByRole("searchbox", { name: "搜索历史" });
  await historySearch.fill("今日交付.csv");
  await auditHistory.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
  await auditHistory.getByText(/打开今日交付，读取这份 CSV/).first().waitFor();
  record(91, "从历史凭原文件找到晨间交付任务", "输入今日交付.csv 后实际历史详情返回原问题和晨报版本");
  await auditHistory.getByText(morning).first().waitFor();
  assert.equal((await snapshot()).version, revised.version);
  record(92, "历史查看旧 960 不回滚当前 920", "实际界面回看旧版摘要，当前核心版本未变");
  async function openHistoryExport(name) {
    await auditHistory.getByRole("button", { name, exact: true }).click();
    const reopened = page.getByRole("complementary", { name: name + " 资源面板", exact: true });
    await reopened.locator("pre").waitFor();
    const value = JSON.parse(await reopened.locator("pre").textContent());
    await reopened.getByRole("button", { name: "关闭", exact: true }).click();
    if (!await auditHistory.isVisible()) {
      await ask("打开历史");
      await historySearch.fill("今日交付.csv");
      await auditHistory.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
    }
    return value;
  }
  const oldExport = await openHistoryExport(older.export.name);
  assert.equal(oldExport.version, morningVersion);
  assert.match(oldExport.summary, morning);
  assert.equal((await snapshot()).version, revised.version);
  record(72, "修订后仍能从源记录打开早报原版", "通过真实历史打开已归档版本 JSON，早报仍是 960，当前未回滚");
  assert.deepEqual(await openHistoryExport(revised.export.name), exported);
  record(98, "应用内重开导出报告内容一致", "从真实历史打开已下载版本的 JSON；逐项比对与下载文件一致");
  const beforeTerms = oldExport.rows.map(row => row.values.value);
  const afterTerms = exported.rows.map(row => row.values.value);
  assert.deepEqual(beforeTerms, ["540", "420"]);
  assert.deepEqual(afterTerms, ["500", "420"]);

  await auditHistory.getByRole("button", { name: "继续此分析", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  record(93, "历史继续恢复最新 920", "原任务和新版汇总在中央工作台显示");
  await tasks.getByText("查看版本差异", {exact:true}).click();
  const diffView = tasks.getByRole("region", {name:"版本差异", exact:true});
  await diffView.getByText("1 组变动 · 1 组不变", {exact:true}).waitFor();
  await diffView.getByText("A：540 → 500（-40）", {exact:true}).waitFor();
  assert.equal(await diffView.getByText(/B：/).count(), 0);
  // In this journey the user restored the original scope after filtering;
  // the last matching result predates the source update but is not the first morning run.
  assert(oldRevision > morningVersion);
  const beforeRevision = await snapshot(oldRevision);
  assert.match(beforeRevision.summary, morning);
  assert.equal(beforeRevision.evidence[0].sha256, createHash("sha256").update(original).digest("hex"));
  for (const [expected, evidenceBytes] of [[beforeRevision, original], [revised, corrected]]) {
    await diffView.getByRole("button", {name:`打开第 ${expected.version} 版依据`, exact:true}).click();
    const deltaEvidence = page.getByRole("complementary", {name: expected.export.name + " 资源面板", exact:true});
    await deltaEvidence.locator("pre").waitFor();
    const proof = JSON.parse(await deltaEvidence.locator("pre").textContent());
    assert.equal(proof.version, expected.version);
    assert.equal(proof.evidence[0].sha256, createHash("sha256").update(evidenceBytes).digest("hex"));
    await deltaEvidence.getByRole("button", {name:"关闭", exact:true}).click();
    assert.equal((await snapshot()).version, revised.version);
  }
  record(79, "同口径差异说明可核对两版", "界面只列 A 厂 540→500（−40），另有 1 组不变；双向核对版本和文件哈希，不回滚当前 920");

  if ((await controls.getAttribute("data-state")) !== "open") await controls.locator(".disclosure-trigger").click();
  await controls.getByLabel("筛选列").selectOption("hold");
  await controls.getByLabel("等于", { exact: true }).fill("40");
  await controls.getByLabel("汇总数值列").selectOption("hold");
  await controls.getByLabel("逐行减去").selectOption("");
  await controls.getByLabel("对照列").selectOption("");
  await controls.getByRole("button", { name: "应用", exact: true }).click();
  await summary.getByText(/hold合计：40/).waitFor();
  assert.equal(await table.getByRole("rowheader", { name: "A", exact: true }).count(), 1);
  assert.equal(await table.getByRole("rowheader", { name: "B", exact: true }).count(), 0);
  record(76, "按暂缓量筛选，仅显示 40 台且不当成交付", "真实表单筛 hold=40 并量化 hold，B 行不在结果中");
  await ask("清除筛选");
  await summary.getByText(/hold合计：40/).waitFor();
  await ask("按 factory 分组，汇总 reported，减去 hold，对照 plan");
  await summary.getByText(correctedSummary).waitFor();

  const beforeDraft = await snapshot();
  const draftBase = `交接草稿：今日交付第 ${beforeDraft.version} 版，实绩 920 台。`;
  await editor.fill(draftBase);
  const sendsBeforeDraft = sent();
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await ordinary.waitFor();
  assert.equal(await editor.inputValue(), draftBase);
  await editor.press("End");
  await editor.press("Space");
  await page.keyboard.insertText("请复核暂缓项。");
  assert.equal(await editor.inputValue(), draftBase + " 请复核暂缓项。");
  assert.equal(sent(), sendsBeforeDraft);
  const afterDraft = await snapshot();
  assert.equal(afterDraft.version, beforeDraft.version);
  assert.match(afterDraft.summary, correctedSummary);
  assert.match((await snapshot(morningVersion)).summary, morning);
  record(89, "返回对话修改交接草稿不回滚任务", "从实际交付工作台退出后草稿仍可编辑；未发送，当前 920 版本和历史 960 同时保留");
  await editor.clear();
  await ask("根据当前分析写交接草稿");
  const handoff = page.locator('article[data-author="assistant"]').filter({
    has: page.getByRole("heading", { name: "交接草稿（未发送）", exact: true }),
  });
  await handoff.getByText(`依据：CSV 工作台 · 第 ${afterDraft.version} 版。`, { exact: true }).waitFor();
  await handoff.getByText(/交付.*合计|reported.*合计/).waitFor();
  assert.match(await handoff.innerText(), /920/);
  assert.doesNotMatch(await handoff.innerText(), /960/);
  const trace = afterDraft.export;
  await handoff.getByRole("button", { name: new RegExp(trace.name.replace(/[.]/g, "[.]")) }).click();
  const precise = page.getByRole("complementary", { name: trace.name + " 资源面板", exact: true });
  await precise.locator("pre").waitFor();
  const basis = JSON.parse(await precise.locator("pre").textContent());
  assert.equal(basis.version, afterDraft.version);
  assert.equal(basis.id, id);
  assert.match(basis.summary, correctedSummary);
  await precise.getByRole("button", { name: "关闭", exact: true }).click();
  record(88, "交接草稿固定到准确结果版本", "从实际工作台发起未发送草稿，链接打开同 ID 同版本的 920 台结果；草稿不引用历史 960");
  await ask("打开历史");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  const search = history.getByRole("searchbox", { name: "搜索历史", exact: true });
  await search.fill("暂缓");
  await history.getByRole("button", { name: /查看详情：/ }).first().waitFor();
  await history.getByText(/暂缓批次的报告保留原件/).first().waitFor();
  record(94, "在历史搜索暂缓能命中相关证据", "暂缓搜索显示实际原件记录，源正文仍可读");
  await editor.fill("这是一条未发送的交接草稿");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await ordinary.waitFor();
  assert.equal(await editor.inputValue(), "这是一条未发送的交接草稿");
  const beforeHistoryShortcut = sent();
  await editor.press("Control+Shift+H");
  await history.waitFor();
  assert.equal(await editor.inputValue(), "这是一条未发送的交接草稿");
  assert.equal(sent(), beforeHistoryShortcut);
  await search.press("Escape");
  await ordinary.waitFor();
  await page.waitForFunction(el => document.activeElement === el, await editor.elementHandle());
  assert.equal(await editor.inputValue(), "这是一条未发送的交接草稿");
  record(70, "从有草稿的对话进出历史不覆盖草稿",
    "Ctrl+Shift+H 可从正在编辑的对话打开历史，Esc 返回原输入框，草稿逐字保留且未提交");
  await ask("打开历史");
  await search.fill("不存在的验收记录 73XY");
  await history.getByText("没有找到历史记录。", { exact: true }).waitFor();
  await search.clear();
  await history.getByRole("button").filter({ hasText: "早上九点有安排吗？" }).first().waitFor();
  record(95, "无匹配提示明确，清除能返回列表", "历史搜索没有结果；清除后晨间问答重新可见");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const answer = page.locator('article[data-author="assistant"]').filter({ hasText: "交付摘要已生成，是模拟资料。" });
  const copy = answer.getByRole("button", { name: "复制回答", exact: true });
  await copy.focus();
  await copy.press("Enter");
  await answer.getByRole("status").filter({ hasText: "已复制" }).waitFor();
  for (const theme of ["dark", "light"]) {
    await switchAppearance(theme);
    await assertContrast(answer.getByText("交付摘要已生成，是模拟资料。", { exact: true }));
    await copy.press("Shift");
    await assertContrast(copy, true);
    await process.press("Enter");
    await steps.first().waitFor();
    await assertContrast(process, true);
    await assertContrast(steps.nth(1).locator(".run-step-title small"));
    await process.press("Escape");
    await steps.first().waitFor({ state: "hidden" });
  }
  await switchAppearance("system");
  await editor.fill("");
  await editor.press("Control+V");
  assert.equal(await editor.inputValue(), "交付摘要已生成，是模拟资料。");
  record(99, "复制回答后可粘贴干净正文", "真实剪贴板粘贴仅含答复，不含执行日志、HTML 协议或文件按钮");
  await page.setViewportSize({ width: 420, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await brief.press("Enter");
  await preview.waitFor();
  await preview.frameLocator("iframe").getByRole("heading", { name: "今日交付摘要", exact: true }).waitFor();
  const closeCompactPreview = preview.getByRole("button", { name: "关闭", exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "关闭"
    && Boolean(document.activeElement.closest(".resource-panel")));
  await assertReduced(preview);
  assert(await editor.isVisible());
  assert(await fit());
  await businessShot(page, "W03", "ceo-html-narrow-dark");

  await closeCompactPreview.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await answer.getByText("交付摘要已生成，是模拟资料。", { exact: true }).waitFor();
  await page.waitForFunction(() => Boolean(document.activeElement?.closest("#chat-pane")));
  await upload("储能站点.csv", '\uFEFF地区,交付,扣除,目标,备注,编号,负荷（兆瓦）,纬度,经度\n"东,区",0,0,10,"第一行\n第二行",001,-1.25,31.20,121.48\n北区,,0,10,缺数据,002,0,,\n',
    "打开储能站点台账，在地图上对照列表，没有坐标的项目单列。");
  await summary.getByText(/原始视图/).waitFor();
  const storage = (await rpc("timeline")).structuredAnalyses[0];
  assert.notEqual(storage.id, id);
  assert.deepEqual(storage.geography.points.map(p => p.rowKey), ["line_2"]);
  assert.deepEqual(storage.geography.unlocated.map(p => [p.rowKey, p.reason]), [["line_4", "missing"]]);
  const mapRegion = tasks.getByRole("region", { name: "位置地图" });
  const mapPin = mapRegion.getByRole("button", { name: "第 2 行，纬度 31.2，经度 121.48" });
  await mapPin.waitFor();
  await mapRegion.getByText("未定位 · 1 条").click();
  const missingPin = mapRegion.getByRole("button", { name: "第 4 行 · 缺少经纬度", exact: true });
  await missingPin.waitFor();
  assert.equal(await mapRegion.getByRole("group", { name: "按经纬度查看记录" }).getByRole("button").count(), 1);
  record(32, "有坐标的站点呈现地图，无坐标者单列", "已上传 CSV 的点使用原始经纬度，缺坐标的第 4 行不绘制并独立呈现");

  await missingPin.focus();
  await missingPin.press("Enter");
  assert.equal(await missingPin.getAttribute("aria-pressed"), "true");
  assert.equal(await mapPin.getAttribute("aria-pressed"), "false");
  await mapPin.focus();
  await mapPin.press("Enter");
  const mapRows = tasks.getByRole("region", { name: "分析结果", exact: true });
  const mapRow = mapRows.locator("[data-slot=disclosure]").filter({ hasText: /东,区/ });
  await mapRow.locator(".disclosure-trigger").waitFor();
  assert.equal(await mapRow.getAttribute("data-selected"), "true");
  await mapRegion.getByRole("status").filter({ hasText: "已选：第 2 行" }).waitFor();
  await missingPin.click();
  await mapRow.locator(".disclosure-trigger").click();
  await mapRow.getByRole("button", { name: "核对", exact: true }).click();
  assert.equal(await mapPin.getAttribute("aria-pressed"), "true");
  assert.equal(await missingPin.getAttribute("aria-pressed"), "false");
  await page.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  await mapRow.locator(".disclosure-trigger").click();
  record(33, "储能地图与列表联动", "实测键盘点地图选中同一行，列表核对反向高亮同一点；未定位行不冒充零坐标");
  await page.setViewportSize({ width: 420, height: 800 });
  const storageRecords = tasks.getByRole("region", { name: "分析结果", exact: true });
  await storageRecords.getByText(/东,区/).click();
  await storageRecords.getByText("001", { exact: true }).waitFor();
  await storageRecords.locator("[data-slot=disclosure][data-state=open]").getByText("负荷（兆瓦）", { exact: true }).waitFor();
  await storageRecords.getByText("-1.25", { exact: true }).waitFor();
  await storageRecords.getByText(/北区/).click();
  assert.equal(await storageRecords.locator('[data-slot=disclosure][data-state=open]').count(), 2);
  assert(await storageRecords.getByText("0", { exact: true }).count() >= 2);
  assert(await fit());
  record(38, "储能多列宽表在 420px 可读", "展开两条记录，查看负荷与编号，不需要页面横移");
  record(39, "同一窄窗保留负号、零和单位", "真实 -1.25、0、兆瓦均可从展开行读取");
  await page.setViewportSize({ width: 1360, height: 900 });
  await ask("按 地区 分组，汇总 交付，减去 扣除，对照 目标");
  await summary.getByText(/缺失值不计入/).waitFor();
  assert.match(await summary.innerText(), /交付 − 扣除合计：0/);
  assert.doesNotMatch(await summary.innerText(), /比值：/);
  record("reuse", "换一套列名与数据仍生效，不能把缺失算成 0",
    "实际 UTF-8 BOM、引号内逗号、跨行字段与 001 前导 0；0 正常计入，缺值抑制比值");
  await ask("返回对话");
  await tasks.waitFor({ state: "hidden" });
  assert.equal(await page.locator(".resource-panel:visible").count(), 0);
  assert(await editor.isEnabled());
  record(40, "退出储能不保留空白侧栏", "回到普通对话，右侧预览不存在，输入可用");
  await upload("野外观测.csv", "Name,lat,lon,类别\n东点,0,179.9,有效\n西点,0,-179.9,有效\n无效点,91,120,待核\n",
    "打开野外观测的 CSV 工作台");
  const surveyMap = tasks.getByRole("region", { name: "位置地图" });
  await surveyMap.getByRole("button", { name: "东点，纬度 0，经度 179.9" }).waitFor();
  await surveyMap.getByRole("button", { name: "西点，纬度 0，经度 -179.9" }).waitFor();
  await surveyMap.getByText("未定位 · 1 条").click();
  await surveyMap.getByRole("button", { name: "无效点 · 经纬度无效" }).waitFor();
  await surveyMap.getByRole("button", { name: "东点，纬度 0，经度 179.9" }).click();
  await ask("筛选 Name=西点");
  await summary.getByText(/Name = 西点/).waitFor();
  await surveyMap.getByRole("button", { name: "西点，纬度 0，经度 -179.9" }).waitFor();
  assert.equal(await surveyMap.locator("button[aria-pressed=true]").count(), 0);
  assert.equal(await surveyMap.getByRole("button", { name: /东点/ }).count(), 0);
  await ask("返回对话");
  await tasks.waitFor({ state: "hidden" });
  record("geo-reuse", "英语列、合法零纬度、越界和版本变化", "换为野外观测 CSV；经度 ±179.9 可读，越界单列，筛选换版后清除旧选点");
  await reviewStorageOriginal(page, { ask, docs: documents, calls, record });
  await ask("看储能并网的计划和实际时间线。");
  const plan = page.getByRole("region", { name: "储能并网里程碑", exact: true });
  await plan.locator(".panel-timeline").waitFor();
  await plan.getByText("计划并网", { exact: true }).waitFor();
  await plan.getByText("实际并网", { exact: true }).waitFor();
  await plan.getByText("尚无实际验收日期", { exact: true }).waitFor();
  record(35, "储能时间线区分计划、实际与未发生", "同一界面分列计划和实绩标签，未发生事项没有假实际日期");
  const stopWatchingFlow = await page.evaluateHandle(() => {
    const monitor = { exposed: false };
    const inspect = () => {
      const answers = document.querySelectorAll('article[data-author="assistant"]');
      const text = answers[answers.length - 1]?.innerText ?? "";
      monitor.exposed ||= /"nodes"|"edges"|"rank"|deliver_flowchart/.test(text);
    };
    const observer = new MutationObserver(inspect);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => { inspect(); observer.disconnect(); return monitor.exposed; };
  });
  await ask("画一张储能并网依赖流程图，标出审批延误的影响。");
  const flow = page.getByRole("figure", { name: "储能并网依赖", exact: true });
  const nodes = flow.locator("[data-diagram-node]");
  const edges = flow.locator("[data-diagram-edge]");
  const advance = index => fs.writeFileSync(path.join(data, `ceo-flow-advance-${index}`), "");
  await flow.waitFor();
  assert.equal(await nodes.count(), 0, "标题先于节点");
  for (const [index, label] of ["设备安装", "审批延误", "影响：设备联调"].entries()) {
    advance(index + 1);
    await nodes.nth(index).getByText(label, { exact: true }).waitFor();
    assert.equal(await nodes.count(), index + 1, "节点只能逐个出现");
    assert.equal(await edges.count(), 0, "收到连线前不预画依赖");
  }
  const tail = "延误影响只用于场景演练。";
  advance(4);
  await edges.first().waitFor({ state: "attached" });
  assert.equal(await edges.count(), 1);
  assert.equal(await page.getByText(tail, { exact: true }).count(), 0);
  advance(5);
  await edges.nth(1).waitFor({ state: "attached" });
  assert.equal(await edges.count(), 2);
  const flowAnswer = page.locator('article[data-author="assistant"]').filter({ has: flow });
  assert.notEqual(await flowAnswer.getAttribute("data-status"), "完成", "连线在传输结束前已显示");
  advance(6);
  await flowAnswer.and(page.locator('[data-status="完成"]')).getByText(tail, { exact: true }).waitFor();
  assert.equal(await stopWatchingFlow.evaluate(stop => stop()), false, "流式期间不展示模型协议");
  await stopWatchingFlow.dispose();
  record(36, "流程不等回答结束，逐节点与依赖出现，不露源码",
    "本地 HTTP 分帧并逐步解锁；实测 0→1→2→3 个节点、0→1→2 条边，末尾说明在完成后可见，过程中未见原始参数");
  const activeDelay = flow.getByRole("button", { name: "审批延误", exact: true });
  await activeDelay.press("Enter");
  const downstream = flow.getByRole("region", { name: "后续影响", exact: true });
  await downstream.getByText("影响：设备联调", { exact: true }).waitFor();
  assert.equal(await downstream.getByText("设备安装", { exact: true }).count(), 0);
  await assertReduced(flow);
  await activeDelay.click();
  await downstream.waitFor({ state: "hidden" });
  record(68, "减少动效时反馈仍可读，交互与焦点不断",
    "Chromium reduce 下等待指示静止且可见；执行过程可键盘展开关闭并保留焦点，窄窗预览可键盘开关并回到对话，仍可逐步看到流程节点并操作下游");
  record(37, "键盘和点击可打开或收起延误下游", "从图上选审批延误，只列设备联调而不列其上游安装；再次选择可收起");
  await ask("打开历史");
  await search.fill("今日交付.csv");
  await history.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
  await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  assert.equal((await snapshot()).id, id);
  record(31, "独立的储能现场不妨碍恢复交付", "储能有另一任务 ID，经历史继续后恢复原交付 920");

  await reviewSuppliers(page, { ask, upload, record, tasks, summary, calls, rpc });
  const mailQuestion = await questionIn("只写邮件草稿，请勿发送。");
  assert(mailQuestion);
  fs.writeFileSync(path.join(data, "ceo-pending-mail"), String(mailQuestion));
  await restart();
  const mail = page.getByRole("dialog");
  const attention = page.getByRole("button", { name: "查看待确认", exact: true });
  await attention.waitFor();
  const repeated = events.findLast(packet => packet.name === "surface.updated"
    && packet.data?.surface?.id === "high-impact:ceo-mail");
  assert(repeated, "startup confirmation replay must use a real transport payload");
  await page.evaluate(async packet => {
    window.__deliveryDispatch(packet);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, repeated);
  assert.equal(await mail.count(), 0, "启动时的重复事件不能自动打开确认弹窗");
  assert(!fs.existsSync(path.join(data, "unexpected-mail-send")));
  record(108, "待授权的操作在重启时只提示", "真实启动恢复有待确认提醒，尚未打开弹窗或执行");
  await attention.click();
  await mail.getByText("发送邮件前确认", { exact: true }).waitFor();
  await mail.getByText(/procurement@example.test/).waitFor();
  await mail.getByRole("button", { name: "取消", exact: true }).click();
  await mail.waitFor({ state: "hidden" });
  assert(!fs.existsSync(path.join(data, "unexpected-mail-send")), "取消不能调用注册的模拟邮件适配器");
  const observed = (await rpc("timeline")).surfaces.find(surface => surface.id === "high-impact:ceo-mail");
  assert(observed && observed.phase === "settled" && observed.actions.length === 0);
  record(60, "取消后没有发送邮件", "真实取消操作后，隔离邮件发送适配器零调用；未接入真实邮箱");
  record(90, "取消授权后操作进入终态", "高影响实例已结束且无后续动作，确认未执行");
  await ask("打开历史");
  await search.fill("今日交付.csv");
  await history.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
  await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  const forecastSource = await snapshot();
  await ask("根据当前分析，以今天 920 的已确认交付展示缺口和补回数量的情景推演。");
  const forecast = page.getByRole("region", { name: "交付情景推演", exact: true });
  const deficit = page.getByRole("heading", { name: "今日缺口 80 台", exact: true });
  await deficit.waitFor();
  await forecast.waitFor();
  await page.getByText(/已确认 920 台，不是明日预测/).waitFor();
  await forecast.getByText("情景预计", { exact: true }).waitFor();
  record(83, "实际与预测有独立标签", "确认 920 在正文，推演预测在单独控件区");
  assert((await deficit.boundingBox()).y < (await forecast.boundingBox()).y);
  record(81, "决策摘要先提示缺口 80", "真实渲染中，缺口标题位于交互面板之前");
  await page.getByText(/先差 40 台；从早报到修订又减少 40 台/).waitFor();
  record(82, "缺口由两个不同的 40 组成并解释", "界面保留早报较计划少 40 与修订再减 40 的说明");
  const scenarioSlider = forecast.getByRole("slider", { name: /补回数量/ });
  for (const theme of ["dark", "light"]) {
    await switchAppearance(theme);
    assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "0");
    await scenarioSlider.press("ArrowRight");
    await assertContrast(scenarioSlider, true);
    assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "1");
    await scenarioSlider.press("Home");
  }
  await switchAppearance("system");
  record(67, "真实外观切换后组件可读、可操作，工作现场不丢",
    "从设置分别切到浅色和深色；实测对话与执行过程、PDF 同一页画布、CSV 表头及表单、统计图重新着色、图表浮层还焦与情景滑块，使用实际焦点与色彩");
  await scenarioSlider.focus();
  const old = (await snapshot()).version;
  for (let i = 0; i < 20; i++) await scenarioSlider.press("ArrowRight");
  await forecast.getByText(/940/).waitFor();
  assert.equal((await snapshot()).version, old);
  assert.match((await snapshot()).summary, correctedSummary);
  record(84, "增量推演 +20 得 940，确认仍为 920", "真实键盘调参数，前端计算 940，核心交付快照及版本均不改变");
  await scenarioSlider.press("Home");
  await scenarioSlider.press("ArrowLeft");
  await forecast.getByText(/920/).waitFor();
  assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "0");
  await page.getByText(/来源：今日交付\.csv 修订结果/).waitFor();
  const ownTurn = page.locator('article[data-author="assistant"]').filter({ has: forecast });
  await ownTurn.getByText(new RegExp("已选分析依据：第 " + forecastSource.version + " 版")).waitFor();
  const forecastExport = forecastSource.export;
  await ownTurn.getByRole("button", {name: new RegExp(forecastExport.name.replace(/[.]/g, "[.]"))}).click();
  const inspected = page.getByRole("complementary", {name: forecastExport.name + " 资源面板", exact: true});
  await inspected.locator("pre").waitFor();
  const readback = JSON.parse(await inspected.locator("pre").textContent());
  assert.equal(readback.version, forecastSource.version);
  assert.equal(readback.id, id);
  assert.match(readback.summary, correctedSummary);
  assert.doesNotMatch(readback.summary, /合计：960/);
  await inspected.getByRole("button", {name: "关闭", exact: true}).click();
  record(87, "推演的来源依据固定到用户选定版本", "实际推演控件旁有可点击的版本依据，打开后 ID、版本、920 台结果均准确，预测不覆盖原始结果");
  await ask("补回改成 30");
  await page.getByRole("status").filter({ hasText: "已把「补回数量」调整为 30 台" }).waitFor();
  assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "30");
  await forecast.getByText(/950/).waitFor();
  assert.equal((await snapshot()).version, old);
  assert.match((await snapshot()).summary, correctedSummary);
  record(85, "自然语言调整当前控件到 +30", "实际对话调整同一个滑块至 30，预测重算 950，原始交付仍为 920 且核心版本未变");

  await ask("把「交付情景推演」的「补回数量」设为 -1 台。");
  await page.getByRole("status").filter({ hasText: "超出面板范围" }).waitFor();
  assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "30");
  record(86, "低于 0 的输入不污染估算", "键盘下界拦住越界；明确要求 -1 台时实际提示超出范围，原值仍 30");
  const delayedChange = holdResponse(packet => packet.method === "chat.send" && Boolean(packet.params?.panel_change));
  try {
    await ask("把「交付情景推演」的「补回数量」设为 40 台。");
    await delayedChange.arrived;
    await scenarioSlider.focus();
    await scenarioSlider.press("ArrowRight");
    assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "31");
  } finally {
    delayedChange.release();
  }
  await page.getByRole("status").filter({ hasText: "保留了较新的值" }).waitFor();
  assert.equal(await scenarioSlider.getAttribute("aria-valuenow"), "31");
  await forecast.getByText(/951/).waitFor();
  record("panel-cas", "越界与延迟回执不能覆盖原控件", "核心拒绝 -1；延迟 40 时再次手调到 31，旧回包不覆盖 31，预测为 951");
  const longRows = Array.from({ length: 45 }, (_, i) => `第${i + 1}批,${i + 1},原始记录`);
  await upload("长批次复核.csv", ["批次,复核量,来源", ...longRows].join("\n"), "打开宽窗的批次长表");
  await summary.getByText(/45 \/ 45 行/).waitFor();
  const longTable = tasks.getByRole("table", { name: "分析结果", exact: true });
  await longTable.getByRole("columnheader", { name: "复核量", exact: true }).waitFor();
  const longRow = longTable.getByRole("rowheader", { name: "第35批", exact: true });
  await longRow.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const sticky = longTable.getByRole("columnheader", { name: "复核量", exact: true });
  const inView = await sticky.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const pane = document.querySelector(".workspace-root-view").getBoundingClientRect();
    return bounds.top >= pane.top - 1 && bounds.bottom <= pane.bottom;
  });
  if (!inView) record(56, "滑动长表中段时列头仍可辨认", "宽窗真实滚到第 35 批，表头被上方裁掉，需修复", "gap");
  else record(56, "滑动长表中段时列头仍可辨认", "实际滚到第 35 批，单位/列名仍在工作区可见");
  await ask("返回对话");
  const crashPrompt = "交接前清点仍在运行的独立任务";
  const crashText = "交接清点已开始，本段已经记下。";
  await ask(crashPrompt);
  await page.getByText(crashText, { exact: true }).waitFor();
  const crashId = await questionIn(crashPrompt);
  assert(crashId);
  waitForCheckpoint(crashId, crashText); // Kill only after the real partial text is durable.
  const sentCount = sent();
  await restart({ crash: true });
  const stale = stream(crashId);
  await stale.getByText("回答中断", { exact: true }).waitFor();
  await stale.getByText(crashText, { exact: true }).waitFor();
  assert.equal(sent(), sentCount);
  assert.equal((await rpc("timeline")).streams.filter(frame => frame.question === crashId).length, 0);
  record(107, "核心意外退出后不重跑中断任务", "SIGKILL 后恢复同一问题的部分内容并标回答中断，无新提交或运行流");
  await ask("道一声晚安");
  await page.locator('article[data-author="assistant"][data-status="生成中"]')
    .getByText("今天辛苦了。", { exact: true }).waitFor();
  record(63, "普通闲聊在回复结束前可读", "普通文本首先出现在生成中气泡，之后才归档");
  await page.getByText("今天辛苦了。", { exact: true }).waitFor();
  record(109, "核心故障后新问答仍能处理", "真实重启后从输入发送普通问题并收到独立答复");
  assert.equal(await tasks.count(), 0);
  await page.locator('article[data-author="assistant"][data-status="完成"]').getByText("今天辛苦了。", { exact: true }).waitFor();
  ageTimeline();
  // Test-only clock/scene fixture: no recent conversation or saved application view.
  await page.evaluate(() => {
    for (const name of ["yunyi.primary-document", "yunyi.workspace-task", "yunyi.analysis-root-visible"])
      localStorage.removeItem(name);
    sessionStorage.removeItem("yunyi:composer-draft");
  });
  await restart();
  const standby = page.getByRole("heading", { name: "今天想做什么？", exact: true });
  await standby.waitFor();
  await ask("打开历史");
  await history.getByRole("button").filter({ hasText: "道一声晚安" }).first().waitFor();
  await turnToolbar.getByRole("button", { name: "返回对话", exact: true }).click();
  await standby.waitFor();
  record(119, "没有恢复现场时冷启动待命，仍可调出历史", "用实际旧过期对话与真实核心重启，能从待命开历史并返回");
  await ask("早上好");
  await page.getByText("早上好，准备就绪。", { exact: true }).waitFor();
  assert.equal(await tasks.count(), 0);
  assert.equal(await page.locator(".resource-panel:visible").count(), 0);
  record(120, "待命普通问答不自动启动工作台", "待命直接提问收到自然回复，没有附加工作台或预览");
  await ask("核对供应侧记录的缺字段问题，只说明结论。");
  const explanatoryText = "报表说明：供应侧有缺失字段，不能拿缺值计算。";
  const invalidQuery = page.locator('article[data-author="user"]').filter({ hasText: "核对供应侧记录的缺字段问题" });
  const badResult = page.getByText(explanatoryText, { exact: true });
  const failedHint = invalidQuery.getByRole("button", { name: "重试", exact: true });
  const detailPreserved = await Promise.race([
    badResult.waitFor().then(() => true), failedHint.waitFor().then(() => false),
  ]);
  assert.equal(await page.getByText(/not_a_valid_panel_node/).count(), 0);
  if (detailPreserved) record(103, "无效组件不泄漏结构，并保留说明", "实际核心拒绝无效节点，仍保留文字说明");
  else record(103, "无效组件应保留可用说明", "界面未泄漏结构，但只给失败重试；原说明缺失", "gap");
  await reviewTimeWindows(page, { upload, tasks, summary, record, rpc, ask, deliveryId: id });
  await reviewCurrencyUnits(page, { upload, tasks, summary, record, rpc });
  await reviewMapMaterials(page, { ask, docs: documents, calls, rpc, tasks, summary, record });

  // A second independent workbench also projects the feed, but only inside the
  // current filtered rows; publishing an alert never changes its source schema.
  await upload("批次筛选核对.csv", original, "读取这份 CSV，检查批次筛选。");
  await summary.getByText(/原始视图/).waitFor();
  await matched.waitFor();
  await controls.locator(".disclosure-trigger").click();
  await controls.getByLabel("筛选列").selectOption("factory");
  await controls.getByLabel("等于", { exact: true }).fill("B");
  await controls.getByRole("button", { name: "应用", exact: true }).click();
  await summary.getByText(/factory = B/).waitFor();
  assert.equal(await reminders.count(), 0, "当前筛选排除了该批次，不应保留提醒");
  await controls.getByLabel("筛选列").selectOption("");
  await controls.getByRole("button", { name: "应用", exact: true }).click();
  await matched.waitFor();
  record("batch-reminder-filter", "同一提醒随当前 CSV 记录范围变化", "另一工作台筛选 B 批隐藏 A 提醒；恢复全部记录才重现。");
};
