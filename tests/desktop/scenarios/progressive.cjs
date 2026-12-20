const {expandFigure} = require("../support/figure-menu.cjs");
const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { checkReadingLane } = require("./visual-live.cjs");

function contrast(foreground, background) {
  function luminance(rgb) {
    const linear = rgb.match(/[\d.]+/g).slice(0, 3).map(channel => {
      const v = Number(channel) / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  }
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

async function checkContrast(locator, background, name) {
  const surface = await background.elementHandle();
  try {
    const [ink, canvas] = await locator.evaluate((el, background) => new Promise(resolve => {
      // 外观切换和 Chromium 绘制异步；在同一帧取前景与背景，避免读到两套主题。
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const pixel = document.createElement("canvas");
        pixel.width = pixel.height = 1;
        const context = pixel.getContext("2d");
        const layers = [];
        for(let layer = background; layer; layer = layer.parentElement)
          layers.unshift(getComputedStyle(layer).backgroundColor);
        for(const color of layers) {
          context.fillStyle = color;
          context.fillRect(0,0,1,1);
        }
        const rgb = Array.from(context.getImageData(0,0,1,1).data).slice(0,3).join(",");
        resolve([getComputedStyle(el).color, "rgb(" + rgb + ")"]);
      }));
    }), surface);
    assert(contrast(ink, canvas) >= 4.5, `${name}: ${ink} / ${canvas} 必须达到 4.5:1`);
  } finally {
    await surface.dispose();
  }
}

async function progressive(page, { data, holdResponse }) {
  const advance = (index) => fs.writeFileSync(path.join(data, `advance-${index}`), "");
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息" });
  await editor.fill("用内置面板演示杠杆，给我说明、图形、控件和配重比较。");
  await editor.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
  assert.equal(await page.locator("article[data-author=user]").count(), 0, "输入法确认候选不提交问题");
  await editor.press("Enter");
  const reply = page.locator("article[data-author=assistant]").first();
  const panel = reply.getByRole("region", { name: "杠杆实验" });
  const slider = panel.getByRole("slider", { name: "动力臂" });

  const pending = page.locator("article[id^='reply-in-progress-']");
  const heading = reply.getByRole("heading", {name: "杠杆实验原理", exact: true});
  await page.locator(".command-status").getByText("正在处理", {exact: true}).waitFor();
  assert.equal(await pending.count(), 0, "等待应留在输入条，而非插入空回答");
  assert.equal(await heading.count(), 0, "没收到模型内容时不能显示正文或伪造进度");
  await businessShot(page, "A01", "motion-waiting-for-model");
  advance(0);
  await heading.waitFor();
  await businessShot(page, "A01", "motion-streaming-markdown");
  const headingHandle = await heading.elementHandle();
  await reply.locator("strong").getByText("动力臂越长，所需的力越小。", { exact: true }).waitFor();
  assert.equal(await pending.count(), 1, "未闭合的加粗在生成中已排版");
  assert.equal(await panel.count(), 0, "正文先就绪");
  advance(1);
  await reply.getByText("参考资料", {exact: true}).waitFor();
  assert.equal(await reply.locator("strong").first().textContent(), "动力臂越长，所需的力越小。", "粗体中文标点后直接跟数字也不露标记");
  assert.equal(await reply.getByRole("link", {name: "参考资料"}).count(), 0, "未完成链接不可点");
  advance(2);
  await reply.getByRole("link", {name: "参考资料"}).waitFor();
  await reply.getByRole("table").getByRole("cell", {name: "力臂长度"}).waitFor();
  assert.equal(await pending.count(), 1, "Markdown 表格继续在生成中显示");
  advance(3);

  const chart = panel.locator("canvas, .plot svg, .common-chart svg[role=img], .trend-reader svg[role=img]").first();
  await chart.waitFor();
  assert.equal(await slider.count(), 0, "只有完成的图形节点进入面板");
  const chartHandle = await chart.elementHandle();
  assert(await headingHandle.evaluate((el) => el.isConnected), "置入图表不重挂已读标题");
  advance(4);

  await slider.waitFor();
  const sliderHandle = await slider.elementHandle();
  const metric = panel.locator(".panel-metric-value");
  const before = await metric.innerText();
  await slider.press("ArrowRight");
  const selected = await slider.getAttribute("aria-valuenow");
  assert.notEqual(await metric.innerText(), before, "流式面板的滑块和读数已联动");
  assert.equal(await panel.getByText("忽略摩擦。").count(), 0);
  advance(5);

  const explanation = panel.locator(".panel-note");
  await explanation.waitFor();
  assert.equal(await explanation.getAttribute("data-state"), "closed", "说明默认收起");
  await explanation.locator(".disclosure-trigger").click();
  await panel.getByText("忽略摩擦。", { exact: true }).waitFor();
  const bar = reply.getByRole("region", { name: "三组配重" });
  const dataTable = bar.locator(".panel-readout");
  await bar.locator("[aria-label=图表选项]").click();
  await bar.page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
  await dataTable.getByRole("cell", { name: "乙", exact: true }).waitFor();
  assert.equal(await dataTable.getByRole("cell", { name: "丙", exact: true }).count(), 0, "未配对的分类不补零");
  assert.equal(await slider.getAttribute("aria-valuenow"), selected, "补充说明到达后不重置已操作参数");
  advance(6);

  await dataTable.getByRole("cell", { name: "丙", exact: true }).waitFor();
  await page.locator("article[data-author=assistant][id^=msg-]").first().waitFor();
  assert.equal(await slider.getAttribute("aria-valuenow"), selected, "最终回复继续使用已操作的面板");
  assert.notEqual(await explanation.getAttribute("data-state"), "closed", "说明的展开状态也保留");
  assert.equal(await chartHandle.evaluate((el) => el.isConnected), true, "图表实例不重挂");
  assert.equal(await sliderHandle.evaluate((el) => el.isConnected), true, "控件不重挂");
  const diagram = reply.getByRole("region", { name: "目录决策" });
  await diagram.locator(".diagram-viewport").waitFor();
  await diagram.locator(".diagram-viewport").getByText("否", { exact: true }).waitFor(); // 等待异步布局提交分支标签
  const comparison = reply.getByRole("table", { name: "核对时间" });
  await comparison.getByRole("button", { name: "耗时" }).click();
  assert.match(await comparison.getByRole("row").nth(1).innerText(), /默认/);
  const toggle = panel.getByRole("switch", { name: "启用助力" });
  const choice = panel.getByRole("combobox", { name: "负载档位" });
  await toggle.press("Space");
  assert.equal(await toggle.getAttribute("aria-checked"), "true");
  assert.match(await metric.innerText(), /10/);
  await choice.selectOption({label:"高负载"});
  assert.match(await metric.innerText(), /15/);
  assert.equal(await slider.getAttribute("aria-valuenow"), selected);
  const step = reply.getByText("核对选择", { exact: false });
  await step.click();
  await reply.getByText("看本次保存的位置。", { exact: true }).waitFor();
  const timeline = reply.getByRole("region", {name:"操作时间线"});
  const first = timeline.getByRole("button", {name:/开始检查/});
  const last = timeline.getByRole("button", {name:/完成检查/});
  await first.press("Enter");
  assert.equal(await first.getAttribute("aria-pressed"), "true");
  assert.equal(await last.getAttribute("aria-pressed"), "false");
  await last.press("Space");
  assert.equal(await first.getAttribute("aria-pressed"), "false");
  assert.equal(await last.getAttribute("aria-pressed"), "true");
  const engineering = reply.getByRole("region", { name: "工程资料" });
  await engineering.locator("[data-gantt-band]").first().waitFor();
  await engineering.locator("[data-er-field='message_id']").waitFor();
  assert.equal(await engineering.locator("[data-er-cardinality=to]").textContent(), "0..*");
  const order = await reply.locator(".body, section.panel").evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label") ?? item.textContent.trim()));
  assert.match(order[0], /杠杆实验原理[\s\S]*动力臂越长[\s\S]*参考资料[\s\S]*力臂长度/);
  assert.deepEqual(order, [
    order[0], "杠杆实验", "下面比较三组配重。", "三组配重",
    "再看保存目录的分支。", "目录决策", "核对时间", "下一步", "最后核对选中的目录。", "工程资料", "图后的说明仍按原顺序显示。",
  ]);
  await checkReadingLane(reply, page, bar.locator(".panel-chart"));
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  if (evidence) {
    fs.mkdirSync(evidence, {recursive: true});
    await bar.evaluate(el => el.scrollIntoView({block: "center"}));
    await page.screenshot({path: path.join(evidence, "chat-light.png")});
    await panel.evaluate(el => el.scrollIntoView({block: "center"}));
    await page.screenshot({path: path.join(evidence, "chat-interactive.png")});
  }
  await page.setViewportSize({width: 390, height: 845});
  await page.emulateMedia({colorScheme: "dark", reducedMotion: "reduce"});
  await checkReadingLane(reply, page, bar.locator(".panel-chart"));
  const toolbar = page.locator(".toolbar");
  // Chromium 可能下一帧才把仿真的系统配色应用到 CSS；仍检查最终精确颜色。
  await page.waitForFunction(() => {
    const element = document.querySelector(".toolbar");
    if (!element) return false;
    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 1;
    const context = pixel.getContext("2d");
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0,0,1,1);
    return Array.from(context.getImageData(0,0,1,1).data).slice(0,3).every(channel => channel < 64);
  });
  const nativeCaption = await page.evaluate(() => window.isTauri === true);
  assert.equal(await toolbar.locator(".brand").count(), nativeCaption ? 0 : 1, "原生标题栏与 Web 品牌只出现其一");
  if (!nativeCaption) {
    await checkContrast(toolbar.locator(".brand"), toolbar, "网页运行时的深色应用标题");
    assert.notEqual(await toolbar.locator(".ds-brand-mark").evaluate(el => getComputedStyle(el).maskImage), "none", "网页品牌使用共用云弧标志");
  }
  await checkContrast(toolbar.getByRole("button", {name: "设置"}), toolbar, "深色设置操作");
  await checkContrast(reply.locator(".body").first(), toolbar, "深色正文");
  await checkContrast(panel.getByText("支点固定。", {exact: true}), toolbar, "深色面板正文");
  await checkContrast(heading, toolbar, "深色标题");
  await checkContrast(metric, toolbar, "深色数值");
  await checkContrast(bar.getByRole("cell", { name: "乙", exact: true }), toolbar, "深色表格");
  if (evidence) {
    await bar.scrollIntoViewIfNeeded();
    await page.screenshot({path: path.join(evidence, "chat-narrow-dark.png")});
  }
  await page.emulateMedia({forcedColors: "active", reducedMotion: "reduce"});
  await page.keyboard.press("Tab");
  await slider.focus();
  assert.equal(await slider.evaluate(el => getComputedStyle(el.closest(".ds-slider").querySelector('[data-slot="slider-track"]')).borderTopStyle), "solid", "高对比度滑轨保留轮廓");
  assert.equal(await slider.evaluate((el) => getComputedStyle(el).outlineStyle), "solid", "键盘焦点可见");
  assert.equal(await slider.getAttribute("aria-valuenow"), selected, "外观变化不重置参数");
  await page.setViewportSize({width: 1360, height: 900});
  await page.emulateMedia({colorScheme: "light", reducedMotion: "no-preference", forcedColors: "none"});
  const chartMenu = bar.locator("[aria-label=图表选项]");
  await chartMenu.click();
  await bar.page().getByRole("menuitemcheckbox",{name:"查看数据", exact: true}).click();
  await chartMenu.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.activeElement?.textContent === "展开图表");
  await page.keyboard.press("Escape");
  await page.waitForFunction(trigger => trigger === document.activeElement, await chartMenu.elementHandle(), {timeout:3000});
  await expandFigure(bar, true);
  const side = page.locator("aside.resource-panel");
  await side.waitFor();
  await page.locator('.layout[data-content-mode="expanded"]').waitFor();
  await reply.waitFor({state:"hidden"});
  assert.equal(await bar.locator(".panel-chart").count(),0,"分栏只绘制一次");
  assert(await side.evaluate((el) => {
    const lane = document.createElement("span");
    lane.style.background = "var(--canvas)";
    el.append(lane);
    try { return getComputedStyle(el).backgroundColor === getComputedStyle(lane).backgroundColor; }
    finally { lane.remove(); }
  }), "图的内容区跟随应用阅读底色，不套独立白卡");
  const expandedPlot = side.locator("canvas, .plot svg, .common-chart svg[role=img], .trend-reader svg[role=img]").first();
  await expandedPlot.waitFor();
  assert.equal(await side.getByText("正在加载面板…").count(), 0);
  if (evidence) {
    await page.screenshot({path: path.join(evidence, "chat-light-expanded.png")});
  }
  const lightPreview = await side.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.emulateMedia({colorScheme: "dark", reducedMotion: "reduce"});
  await page.waitForFunction((light) => {
    const panel = document.querySelector(".resource-panel");
    if (!panel || getComputedStyle(panel).backgroundColor === light) return false;
    const sample = document.createElement("span");
    sample.style.background = "var(--canvas)";
    panel.append(sample);
    try { return getComputedStyle(panel).backgroundColor === getComputedStyle(sample).backgroundColor; }
    finally { sample.remove(); }
  }, lightPreview);
  await checkContrast(side.locator(".resource-title strong"), side, "深色预览标题");
  if (evidence) await page.screenshot({path: path.join(evidence, "chat-dark-expanded.png")});

  assert.equal(await side.locator("header").evaluate(node => getComputedStyle(node).transform), "none");
  await side.getByRole("button", {name: "收起", exact: true}).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "图表选项");
  assert.equal(await page.locator(".surface-transition-trace").count(), 0, "减少动效时没有离场轨迹");
  await page.getByRole("button", {name: "设置", exact: true}).click();
  const preferences = page.getByRole("main", {name: "设置"});
  const title = preferences.getByRole("heading", {name: "设置"});
  await title.waitFor();
  const appearance = preferences.getByRole("combobox", {name: "外观"});
  await appearance.selectOption("light");
  assert.equal(await page.locator("html").getAttribute("data-appearance"), "light");
  await checkContrast(title, preferences, "浅色设置标题");
  await businessShot(page, "S01", "light-settings");
  if (evidence) await page.screenshot({path: path.join(evidence, "settings-light.png")});
  await appearance.selectOption("dark");
  assert.equal(await page.locator("html").getAttribute("data-appearance"), "dark");
  await checkContrast(title, preferences, "深色设置标题");
  if (evidence) await page.screenshot({path: path.join(evidence, "settings-dark.png")});
  const add = preferences.getByRole("button", {name:"添加供应商", exact:true});
  await add.click();
  const dialog = page.getByRole("dialog", {name:"添加供应商"});
  await page.setViewportSize({width:1024,height:640});
  const preset = dialog.getByRole("button",{name:/供应商预设/});
  await preset.press("Enter");
  const presetMenu = page.getByRole("menu",{name:"供应商预设"});
  await presetMenu.waitFor();
  assert(await presetMenu.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) > 0));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await presetMenu.waitFor({state:"hidden"});
  await page.waitForFunction(el => el === document.activeElement, await preset.elementHandle());
  assert(await dialog.isVisible(),"Escape 返回预设按钮并保留设置弹层");
  await preset.press("Enter");
  await page.locator("[role=menuitemradio]:focus").waitFor();
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "自定义");
  await page.keyboard.press("Enter");
  await dialog.getByRole("textbox", {name:"显示名称"}).fill("前端验收供应商");
  await dialog.getByRole("textbox", {name:"API 地址"}).fill("https://example.test");
  const firstModel = dialog.getByRole("textbox",{name:"模型 ID",exact:true});
  await dialog.getByRole("button",{name:"测试连接",exact:true}).click();
  const validation = dialog.getByRole("alert");
  await validation.getByText("请填写模型 ID。",{exact:true}).waitFor();
  await page.waitForFunction(el => document.activeElement === el, await firstModel.elementHandle());
  assert.equal(await firstModel.getAttribute("aria-invalid"),"true");
  const hint = dialog.getByText("留空则使用供应商默认值。",{exact:true});
  assert(await hint.evaluate(el => el.getBoundingClientRect().width >= 145 && el.scrollWidth <= el.clientWidth),
    "1024×640 应完整呈现最大输出说明");
  await firstModel.fill("acceptance-test-model");
  const modelIds = dialog.getByRole("textbox", { name: "模型 ID", exact: true });
  await dialog.getByRole("button", { name: "添加模型", exact: true }).press("Enter");
  const newModel = modelIds.nth(1);
  await newModel.waitFor();
  assert.ok(await newModel.evaluate(node => node === document.activeElement),
    "键盘添加模型后应可在新行直接输入");
  await page.keyboard.type("second-draft-model");
  assert.equal(await newModel.inputValue(), "second-draft-model");
  assert.equal(await modelIds.first().inputValue(), "acceptance-test-model");
  console.log("PASS 键盘添加模型立即进入新模型 ID，原草稿保留");
  await page.setViewportSize({width:390,height:740});
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await businessShot(page, "S02", "narrow-provider-editor");
  const saveProvider = dialog.getByRole("button", {name:"保存供应商"});
  await page.waitForFunction((button) => {
    const box = button.getBoundingClientRect();
    return box.height > 0 && box.bottom <= window.innerHeight &&
      document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("button") === button;
  }, await saveProvider.elementHandle(), {timeout:3000}); // 长表单在小窗仍能直接触达保存
  await saveProvider.focus();
  await page.keyboard.press("Tab");
  assert(await dialog.evaluate(el => document.activeElement === document.body || el.contains(document.activeElement)));
  if (evidence) await page.screenshot({path: path.join(evidence, "settings-editor-narrow.png")});
  await dialog.getByRole("textbox", {name:"显示名称"}).focus();
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "添加供应商");
  await add.click();
  await dialog.getByRole("button",{name:/供应商预设/}).press("Enter");
  await page.getByRole("menuitemradio",{name:"自定义",exact:true}).click();
  await dialog.getByRole("textbox", {name:"显示名称"}).fill("前端验收供应商");
  await dialog.getByRole("textbox", {name:"API 地址"}).fill("https://example.test");
  await dialog.getByRole("textbox", {name:"模型 ID"}).fill("acceptance-test-model");
  const password = dialog.getByLabel("API 密钥", {exact:true});
  assert.equal(await password.getAttribute("type"), "password");
  await dialog.getByRole("button", {name:"测试连接"}).click();
  await dialog.getByText("请填写 API 密钥。", {exact:true}).waitFor();
  await businessShot(page, "S02", "connection-validation");
  const origin = new URL(JSON.parse(fs.readFileSync(path.join(data, "delivery-fixture.json"), "utf8")).pdf).origin;
  await dialog.getByRole("textbox", {name:"API 地址"}).fill(origin + "/v1");
  await password.fill("acceptance-fixture-key");
  const testConnection = dialog.getByRole("button", {name:"测试连接", exact:true});
  const probe = holdResponse(request => request.method === "provider.test");
  try {
    await testConnection.focus();
    await page.keyboard.press("Enter");
    const response = await probe.arrived;
    assert.equal(response.error, undefined, "本机夹具 HTTP 必须已回应，前端尚未收到结果");
    const pending = dialog.locator(".notice");
    assert.equal(await pending.innerText(), "正在测试连接…", "等待核心时必须有明确的即时反馈");
    assert(await pending.evaluate(el => el === document.activeElement), "禁用按钮时焦点应在模态里的进度提示");
    assert(await testConnection.isDisabled() && await saveProvider.isDisabled(), "连接探测期间不能重复提交");
    await businessShot(page, "S02", "connection-pending");
  } finally {
    probe.release();
  }
  await dialog.getByRole("status").getByText("连接成功", {exact:true}).waitFor();
  await page.waitForFunction(el => document.activeElement === el && !el.disabled, await testConnection.elementHandle());
  console.log("PASS S02 真实键盘连接操作：等待提示保留焦点，结束后回到测试连接");
  assert(fs.existsSync(path.join(data, "provider-probe-verified")), "UI 成功状态必须来自真实供应商 HTTP 探测");
  await businessShot(page, "S02", "connection-http-success");
  // 连接检查走真实 HTTP；浏览器夹具不写宿主系统密钥库。
  await password.fill("");
  const context = dialog.getByRole("spinbutton", {name:"上下文窗口"});
  await context.fill("1");
  await dialog.getByRole("button", {name:"保存供应商"}).click();
  const contextError = dialog.getByRole("alert").getByText("上下文窗口须换算为至少 8192 个完整 Token。", {exact:true});
  await contextError.waitFor();
  await page.waitForFunction((input) => {
    const message = document.getElementById(input.getAttribute("aria-describedby"));
    const scroller = input.closest(".settings-fields");
    const frame = scroller.getBoundingClientRect();
    const actions = input.closest("form").querySelector(".settings-actions").getBoundingClientRect();
    return document.activeElement === input && input.getBoundingClientRect().top >= frame.top &&
      message.getBoundingClientRect().bottom <= Math.min(frame.bottom, actions.top);
  }, await context.elementHandle());
  await businessShot(page, "S03", "invalid-context-validation");
  await context.fill("128");
  await contextError.waitFor({state:"detached"});
  assert.equal(await context.getAttribute("aria-invalid"), null);
  await dialog.getByRole("spinbutton", {name:"最大输出（Token）"}).fill("4096");
  await dialog.getByRole("combobox", {name:"图片输入"}).selectOption("supported");
  const saving = holdResponse(request => request.method === "provider.save");
  try {
    await saveProvider.press("Enter");
    const response = await saving.arrived;
    assert.equal(response.error, undefined);
    const pending = dialog.getByRole("status");
    assert.equal(await pending.innerText(), "正在保存供应商…");
    assert(await pending.evaluate(el => el === document.activeElement));
    assert(await saveProvider.isDisabled());
    await businessShot(page, "S03", "provider-saving");
  } finally {
    saving.release();
  }
  await dialog.waitFor({state:"hidden"});
  await page.waitForFunction(el => document.activeElement === el, await add.elementHandle());
  await preferences.getByText("已保存供应商", {exact:true}).waitFor();
  const savedProvider = preferences.locator(".provider").filter({hasText:"前端验收供应商"});
  await savedProvider.getByRole("button", {name:"编辑"}).click();
  const editing = page.getByRole("dialog", {name:"编辑供应商"});
  assert.equal(await editing.getByRole("textbox", {name:"模型 ID"}).inputValue(), "acceptance-test-model");
  assert.equal(await editing.getByRole("spinbutton", {name:"上下文窗口"}).inputValue(), "128");
  assert.equal(await editing.getByRole("spinbutton", {name:"最大输出（Token）"}).inputValue(), "4096");
  assert.equal(await editing.getByRole("combobox", {name:"图片输入"}).inputValue(), "supported");
  console.log("PASS S02 密钥字段遮蔽、缺失凭据的真实核心错误反馈");
  console.log("PASS S03 上下文校验、模型/输出限制/图片能力的实际保存与回读");
  await businessShot(page, "S03", "saved-model-id");
  await editing.getByRole("button", {name:"取消"}).click();
  console.log("PASS 设置小窗表单无横向溢出，关闭归还焦点，保存并重开核对真实核心配置");
  // Remove only the seeded provider in this isolated fixture to recreate the first-model flow.
  assert.equal(await preferences.getByRole("combobox", {name:"默认模型"}).inputValue(), "fake");
  page.once("dialog", event => event.accept());
  await preferences.locator(".provider").filter({hasText:"节点流式夹具"})
    .getByRole("button", {name:"删除", exact:true}).click();
  await preferences.getByText("已删除供应商", {exact:true}).waitFor();
  await savedProvider.getByRole("button", {name:"编辑"}).click();
  const setupKey = editing.getByLabel("API 密钥", {exact:true});
  await setupKey.fill("acceptance-fixture-key");
  await editing.getByRole("button", {name:"测试连接", exact:true}).click();
  const activate = editing.getByRole("button", {name:"保存并设为当前", exact:true});
  await activate.waitFor();
  await setupKey.fill("revised-after-test");
  await activate.waitFor({state:"detached"});
  await setupKey.fill("acceptance-fixture-key");
  await editing.getByRole("button", {name:"测试连接", exact:true}).click();
  await activate.click();
  await preferences.getByText("已保存并设为当前模型：acceptance-test-model", {exact:true}).waitFor();
  assert.equal(await preferences.getByRole("combobox", {name:"默认模型"}).inputValue(), "acceptance-test-model");
  console.log("PASS 首个模型通过实际连接测试后一步保存并启用；修改密钥会取消旧测试结果");
  await appearance.selectOption("system");
  await page.getByRole("button", {name: "返回对话"}).click();
  await editor.waitFor();
  if (!nativeCaption) {
    // 实际 UI 重载，覆盖宿主标记开启时的视图；Windows 验收另查原生窗口本身。
    await page.addInitScript(() => { window.isTauri = true; });
  }
  await page.reload();
  const restored = page.locator("article[data-author=assistant][id^=msg-]").first();
  await restored.getByRole("region", { name: "目录决策" }).locator(".diagram-viewport").waitFor();
  assert.deepEqual(await restored.locator(".body, section.panel").evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label") ?? item.textContent.trim())), order);
  assert.equal(await toolbar.getAttribute("data-native-caption"), "true");
  assert.equal(await toolbar.locator(".brand").count(), 0, "原生标题存在时前端不重复绘制应用名");
  await toolbar.getByRole("button", {name: "设置"}).waitFor({state:"visible"});
  console.log("PASS 宿主标记隐藏重复品牌，原生窗口仍有可达的应用设置");
  console.log("PASS 真实核心流式链路：正文→图→控件→说明；柱图只见已配对数据，参数保留至最终回答");
}

module.exports = { progressive };
