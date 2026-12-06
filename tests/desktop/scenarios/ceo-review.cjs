/** 首段真实入口验收。受控 HTTP 只提供模型回复，不注册 CEO 专用领域或绕过业务判断。 */
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { businessShot } = require("../support/business-evidence.cjs");
const { reviewDocuments } = require("./ceo-documents.cjs");
const { reviewParallel } = require("./ceo-parallel.cjs");
const { reviewSuppliers } = require("./ceo-suppliers.cjs");

exports.ceoReview = async function ceoReview(page, { calls, data, events, request, restart, stageDocuments, ageTimeline }) {
  const record = (id, expected, observed, status = "pass") =>
    console.log("CEO_BROWSER " + JSON.stringify({ id, expected, observed, status }));
  page.setDefaultTimeout(10000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const discovery = page.getByRole("complementary", { name: "发现", exact: true });
  const ask = async (text) => { await editor.fill(text); await editor.press("Enter"); };
  const sent = () => calls.filter(call => call.method === "chat.send").length;
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const tasks = page.getByRole("region", { name: "数据分析工作空间" });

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
  await ask("先给我看今天最重要的三件事");
  await page.getByText("等待模型响应", { exact: true }).waitFor();
  assert(await editor.isEnabled());
  record(6, "提交立即反馈，输入仍可用", "模型正文返回前看到等待状态，输入框可编辑");
  const first = page.getByText("晨报首要事项：今日交付计划 1000 台。", { exact: true });
  await first.waitFor();
  record(7, "重点先显示、其他区域独立加载", "正文先呈现；未验证各业务区块独立加载", "partial");

  await ask("把已有早报整理成可查看的本地网页");
  const brief = page.getByRole("button", { name: /delivery-brief\.html/ });
  await brief.waitFor();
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
  assert(await steps.first().innerText());
  assert(!/create_web_artifact|\{"/.test(await steps.first().innerText()));
  record(8, "执行过程展开、没有原始工具协议", "实际生成网页工具有用户可读步骤；未覆盖失败与多工具", "partial");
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
  await process.press("Escape");
  await steps.first().waitFor({ state: "hidden" });
  record(68, "系统减少动效时仍可用键盘操作执行过程", "真实媒体偏好下展开图标无动画，Enter/Escape 生效；其余动效待逐项审核", "partial");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  record(9, "折叠不跳到另一段消息", "长晨报后同一折叠触发位置偏移不超过 4px");
  await discovery.getByRole("button", { name: "全部忽略", exact: true }).click();
  await discovery.waitFor({ state: "hidden" });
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
  const original = "factory,reported,hold,plan\nA,540,0,560\nB,420,0,440\n";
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
  await table.getByRole("cell", { name: "540", exact: true }).waitFor();
  record(11, "通用 CSV 进入交付工作台", "上传 UI 到真实核心，直接显示可核对原始数据，输入不消失");

  const objective = page.locator(".workspace-objective");
  await objective.locator("summary").click();
  await objective.getByText(/打开今日交付，读取这份 CSV/).waitFor();
  await objective.getByText("第 1 版", { exact: true }).waitFor();
  await objective.locator("summary").click();
  record(12, "当前版和原问题可展开查看", "原话与第 1 版可见；日期不带结构化口径", "partial");
  const controls = tasks.locator(".structured-csv-controls");
  await controls.locator("summary").click();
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
  await figure.locator('summary[aria-label="图表选项"]').click();
  await figure.getByRole("button", { name: "数据", exact: true }).click();
  await figure.getByRole("button", { name: /选择 A · .*540/ }).press("Enter");
  await evidence.getByText("CSV 第 2 行", { exact: false }).first().waitFor();
  await figure.locator('summary[aria-label="图表选项"]').click();
  await figure.getByRole("button", { name: "数据", exact: true }).click();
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

  const { docB, pdf, pdfClose, preview } = await reviewDocuments(page, {
    calls, editor, ask, record, tasks, summary, morning, brief, restart, stageDocuments,
  });

  const { questionIn, stream } = await reviewParallel(page, {
    calls, events, ask, record, rpc, docB, pdf, pdfClose, summary, morning, snapshot, id,
  });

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
  } finally {
    fs.rmSync(hold, { force: true });
  }
  const correctedSummary = /合计：920 · plan合计：1000 · 比值：92%/;
  await summary.getByText(correctedSummary).waitFor();
  await evidence.locator("details").filter({ hasText: "CSV 第 2 行" }).locator("summary").click();
  await evidence.getByText(/hold：40/).waitFor();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const proof = evidence.locator("details[open]").filter({ hasText: "CSV 第 2 行" });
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
  await upload("不兼容.csv", "x,y\n1,2\n", "更新 CSV");
  await page.getByText(/当前 CSV 没有所选列/).waitFor();
  assert.equal((await snapshot()).version, revised.version, "无效修订不能覆盖有效版本");
  await page.getByRole("button", { name: "移除 不兼容.csv", exact: true }).click();
  await editor.clear();
  const link = tasks.getByRole("link", { name: "下载分析与建议", exact: true });
  const [saved] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const exported = JSON.parse(fs.readFileSync(await saved.path(), "utf-8"));
  assert.equal(exported.version, revised.version);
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
  await controls.locator("summary").click();
  await tasks.getByRole("heading", { name: "CSV 工作台", exact: true }).scrollIntoViewIfNeeded();
  await businessShot(page, "W04", "ceo-csv-dual-column");
  await page.setViewportSize({ width: 420, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  assert(await fit());
  assert(await editor.isVisible());
  const compact = tasks.getByRole("region", { name: "分析结果", exact: true });
  await compact.locator("summary").filter({ hasText: "factory：A" }).click();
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
  const exportedName = revised.export.name;
  await auditHistory.getByRole("button", { name: exportedName, exact: true }).click();
  const reopened = page.getByRole("complementary", { name: exportedName + " 资源面板", exact: true });
  await reopened.locator("pre").waitFor();
  assert.deepEqual(JSON.parse(await reopened.locator("pre").textContent()), exported);
  record(98, "应用内重开导出报告内容一致", "从真实历史打开已下载版本的 JSON；逐项比对与下载文件一致");
  await reopened.getByRole("button", { name: "关闭", exact: true }).click();
  if (!await auditHistory.isVisible()) {
    await ask("打开历史");
    await historySearch.fill("今日交付.csv");
    await auditHistory.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
  }
  await auditHistory.getByRole("button", { name: "继续此分析", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  record(93, "历史继续恢复最新 920", "原任务和新版汇总在中央工作台显示");
  await ask("返回对话");
  await ordinary.waitFor();

  await ask("打开历史");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  const search = history.getByRole("searchbox", { name: "搜索历史", exact: true });
  await editor.fill("这是一条未发送的交接草稿");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await ordinary.waitFor();
  assert.equal(await editor.inputValue(), "这是一条未发送的交接草稿");
  record(70, "在历史界面编辑的草稿，返回后不丢失",
    "返回后草稿逐字相同；从别的入口带草稿进入历史未测", "partial");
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
  await editor.fill("");
  await editor.press("Control+V");
  assert.equal(await editor.inputValue(), "交付摘要已生成，是模拟资料。");
  record(99, "复制回答后可粘贴干净正文", "真实剪贴板粘贴仅含答复，不含执行日志、HTML 协议或文件按钮");
  await brief.click();
  await page.setViewportSize({ width: 420, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await preview.waitFor();
  assert(await editor.isVisible());
  assert(await fit());
  await businessShot(page, "W03", "ceo-html-narrow-dark");

  await preview.getByRole("button", { name: "关闭", exact: true }).click();
  await preview.waitFor({ state: "hidden" });
  await upload("储能站点.csv", '\uFEFF地区,交付,扣除,目标,备注,编号,负荷（兆瓦）\n"东,区",0,0,10,"第一行\n第二行",001,-1.25\n北区,,0,10,缺数据,002,0\n',
    "打开储能站点台账");
  await summary.getByText(/原始视图/).waitFor();
  const storage = (await rpc("timeline")).structuredAnalyses[0];
  assert.notEqual(storage.id, id);
  await page.setViewportSize({ width: 420, height: 800 });
  const storageRecords = tasks.getByRole("region", { name: "分析结果", exact: true });
  await storageRecords.getByText(/东,区/).click();
  await storageRecords.getByText("001", { exact: true }).waitFor();
  await storageRecords.locator("details[open]").getByText("负荷（兆瓦）", { exact: true }).waitFor();
  await storageRecords.getByText("-1.25", { exact: true }).waitFor();
  await storageRecords.getByText(/北区/).click();
  assert.equal(await storageRecords.locator('details[open]').count(), 2);
  assert(await storageRecords.getByText("0", { exact: true }).count() >= 2);
  assert(await fit());
  record(38, "储能七列宽表在 420px 可读", "展开两条记录，查看第七列、负荷和编号，不需要页面横移");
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
  await ask("打开历史");
  await search.fill("今日交付.csv");
  await history.getByRole("button", { name: "查看详情：今日交付.csv", exact: true }).click();
  await history.getByRole("button", { name: "继续此分析", exact: true }).click();
  await summary.getByText(correctedSummary).waitFor();
  assert.equal((await snapshot()).id, id);
  record(31, "独立的储能现场不妨碍恢复交付", "储能有另一任务 ID，经历史继续后恢复原交付 920");

  await reviewSuppliers(page, { ask, upload, record, tasks, summary, calls });
  await ask("用今天 920 的已确认交付，展示缺口和补回数量的情景推演。");
  const forecast = page.getByRole("region", { name: "交付情景推演", exact: true });
  const deficit = page.getByRole("heading", { name: "今日缺口 80 台", exact: true });
  await deficit.waitFor();
  await forecast.waitFor();
  assert((await deficit.boundingBox()).y < (await forecast.boundingBox()).y);
  record(81, "决策摘要先提示缺口 80", "真实渲染中，缺口标题位于交互面板之前");
  await page.getByText(/先差 40 台；从早报到修订又减少 40 台/).waitFor();
  record(82, "缺口由两个不同的 40 组成并解释", "界面保留早报较计划少 40 与修订再减 40 的说明");
  const scenarioSlider = forecast.getByRole("slider", { name: /补回数量/ });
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
  record(86, "低于 0 的输入不污染估算", "滑块下界拦住键盘越界，读数保持有效值；尚未验非法文本的就地提示", "partial");
  const crashPrompt = "交接前清点仍在运行的独立任务";
  const crashText = "交接清点已开始，本段已经记下。";
  await ask(crashPrompt);
  await page.getByText(crashText, { exact: true }).waitFor();
  const crashId = await questionIn(crashPrompt);
  assert(crashId);
  const sentCount = sent();
  await restart({ crash: true });
  const stale = stream(crashId);
  await stale.getByText("回答中断", { exact: true }).waitFor();
  await stale.getByText(crashText, { exact: true }).waitFor();
  assert.equal(sent(), sentCount);
  assert.equal((await rpc("timeline")).streams.filter(frame => frame.question === crashId).length, 0);
  record(107, "核心意外退出后不重跑中断任务", "SIGKILL 后恢复同一问题的部分内容并标回答中断，无新提交或运行流");
  await ask("道一声晚安");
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
};
