const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function composition(page) {
  page.setDefaultTimeout(10000);
  await page.setViewportSize({width:1440,height:1040});
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const input = page.getByRole("textbox", {name:"消息"});
  await input.fill("逐步说明门店经营复盘，再给可调的收入敏感性试算。");
  await input.press("Enter");

  const reply = page.locator("article[data-author=assistant][id^='msg-']").last();
  const overview = reply.getByRole("region", {name:"门店经营复盘"});
  const experiment = reply.getByRole("region", {name:"收入敏感性试算"});
  await reply.getByText("这里只演示净增变化，不作为预测。",{exact:true}).waitFor();
  const revenue = overview.getByRole("figure",{name:"营业额走势"});
  const orders = overview.getByRole("figure",{name:"订单数量"});
  const mix = overview.getByRole("figure",{name:"四月渠道构成"});
  const table = overview.getByRole("table",{name:"渠道明细"});
  const diagram = overview.getByRole("figure",{name:"复盘流程"});
  const slider = experiment.getByRole("slider",{name:"每月净增"});
  await revenue.locator(".common-chart svg[role=img]").waitFor();
  await orders.locator(".plot svg").waitFor();
  await mix.locator(".plot canvas").waitFor();
  await slider.waitFor();
  await table.waitFor();
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const shot = async (locator, name) => {
    if (!evidence) return;
    fs.mkdirSync(evidence,{recursive:true});
    await locator.screenshot({path:path.join(evidence,name+".png"),animations:"disabled"});
  };
  await shot(overview.getByRole("region",{name:"规模和需求"}),"01-双图");
  await shot(overview.getByRole("region",{name:"四月收入来源"}),"02-图表和数据表");
  await shot(experiment,"03-参数和图表");

  await diagram.locator(".diagram-viewport").getByText("核对口径",{exact:true}).waitFor();
  for (const target of [orders.locator(".plot"), mix.locator(".plot"), diagram.locator(".react-flow__pane")]) {
    await target.evaluate(element => element.scrollIntoView({ block: "center" }));
    await target.hover();
    const thread = page.locator(".thread");
    const start = await thread.evaluate(element => element.scrollTop);
    const delta = start >= 80 ? -64 : 64;
    await target.evaluate(element => {
      window.addEventListener("wheel", event => {
        element.dataset.wheelCanBlock = String(event.cancelable);
        element.dataset.wheelOverTarget = String(event.composedPath().includes(element));
      }, { capture: true, once: true, passive: true });
    });
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(element => element.dataset.wheelCanBlock !== undefined, await target.elementHandle());
    assert.equal(await target.getAttribute("data-wheel-over-target"), "true", "滚轮命中原消息里的图形");
    assert.equal(await target.getAttribute("data-wheel-can-block"), "false", "图形不阻塞原生滚动");
    await page.waitForFunction(({ start, delta }) =>
      (document.querySelector(".thread").scrollTop - start) * Math.sign(delta) >= 16, { start, delta });
  }
  await diagram.getByRole("button", { name: "核对口径", exact: true }).click();
  await diagram.getByRole("region", { name: "后续影响" }).getByRole("heading", { name: "核对口径 · 后续影响" }).waitFor();
  console.log("PASS SVG、Canvas 和流程图上方的滚轮直接滚动对话");
  const blocks = await reply.locator(".body, section.panel").evaluateAll(items =>
    items.map(el => el.getAttribute("aria-label") || el.textContent.trim()));
  assert.match(blocks.join("|"), /四月营业额达.*\|门店经营复盘\|接下来只改变每月净增.*\|收入敏感性试算\|这里只演示净增变化/);
  const box = locator => locator.boundingBox().then(rect => (assert(rect), rect));
  const rectPair = (a, b) => a.evaluate((first, second) =>
    [first, second].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }), b);
  async function sideBySide(a,b,min=288) {
    // 把两边放在同一个渲染帧里测量，避免另一块图刚加载时聊天跟随滚动。
    const [l,r] = await rectPair(a, await b.elementHandle());
    assert(l.width>=min && r.width>=min && l.x+l.width < r.x && Math.abs(r.y-l.y)<=1, JSON.stringify({l,r}));
  }
  async function stacked(a,b) {
    const [top,bottom] = await rectPair(a, await b.elementHandle());
    assert(Math.abs(top.x-bottom.x)<=1 && bottom.y>top.y+top.height, JSON.stringify({top,bottom}));
  }
  await sideBySide(revenue,orders);
  const tableBlock = overview.locator(".panel-table").filter({has:page.getByRole("table",{name:"渠道明细"})});
  await sideBySide(mix,tableBlock);
  await mix.getByRole("button", {name:"自营", exact:true}).waitFor(); // 配色必须能对应到可见的分类
  const regions = await overview.locator(".panel-grid").evaluateAll(grids =>
    grids.map(grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length));
  assert.deepEqual(regions,[3,2],"数值仍按三列，图表与数据表实际占满两列");
  assert(Math.abs((await box(revenue)).width-(await box(orders)).width)<=1,"并列对照共用相同宽度");
  const setting = experiment.getByRole("region",{name:"试算参数"});
  assert((await box(slider)).y-(await box(setting)).y<86,"控件紧跟参数标题");
  assert.equal(await overview.getByRole("button",{name:"展开"}).count(),1);
  assert.equal(await overview.getByRole("button",{name:"展开图表"}).count(),0);

  await table.getByRole("button",{name:"金额（万元）"}).click();
  assert.match(await table.getByRole("row").nth(1).innerText(), /其他/);
  await table.getByRole("row").nth(1).press("Enter");
  await overview.getByText(/已选：其他/).waitFor();
  await slider.press("ArrowRight");
  assert.equal(await slider.getAttribute("aria-valuetext"),"6 万元");
  const predicted = experiment.getByRole("figure",{name:"接下来六个月的新增收入"});
  const options = predicted.getByRole("button", {name:"图表选项", exact:true});
  const menu = page.getByRole("menu");
  const data = menu.getByRole("menuitemcheckbox", {name:"查看数据", exact:true});
  await options.press("ArrowDown");
  const {x,y,width,height} = await box(menu);
  const viewportSize = page.viewportSize();
  assert(x >= 0 && y >= 0 && x + width <= viewportSize.width && y + height <= viewportSize.height,
    "菜单贴近触发器且完整留在窗口内");
  await data.press("Escape");
  await menu.waitFor({state:"hidden"});
  await page.waitForFunction(el => document.activeElement === el, await options.elementHandle());
  await options.press("ArrowDown");
  await data.press("Enter");
  await predicted.getByRole("table").getByRole("row").last().getByText("36",{exact:true}).waitFor();

  await page.setViewportSize({width:390,height:845});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await stacked(revenue,orders);
  await stacked(mix,tableBlock);
  await stacked(setting,predicted);
  assert.equal(await slider.getAttribute("aria-valuetext"),"6 万元");
  assert(await page.evaluate(() => document.documentElement.clientWidth === document.documentElement.scrollWidth));
  await shot(overview.getByRole("region",{name:"四月收入来源"}),"04-窄窗深色");
  const compactTrigger = experiment.getByRole("button",{name:"展开",exact:true});
  assert.equal(await compactTrigger.count(),1,"窄窗入口不能承诺在右侧打开");
  await compactTrigger.scrollIntoViewIfNeeded();
  await compactTrigger.focus();
  await page.keyboard.press("Enter");
  const compactPreview = page.getByRole("complementary",{name:"收入敏感性试算 面板"});
  const compactClose = compactPreview.getByRole("button",{name:"收起",exact:true});
  await compactClose.waitFor();
  assert.equal(await page.locator(".layout").getAttribute("data-content-mode"),"expanded");
  assert(await compactClose.evaluate(el => el === document.activeElement),"全宽打开后焦点在关闭按钮");
  assert.equal(await page.getByRole("separator",{name:"调整对话与预览宽度"}).count(),0);
  assert.equal(await compactPreview.getByRole("slider",{name:"每月净增"}).getAttribute("aria-valuetext"),"6 万元");
  await page.keyboard.press("Escape");
  await compactTrigger.waitFor();
  assert(await compactTrigger.evaluate(el => el === document.activeElement),"全宽退出后归还焦点");

  // 同一长回答在全宽预览期间仍能调整窗口；返回时焦点必须落在实际可见的入口。
  const focusGeometry = () => compactTrigger.evaluate(button => {
    const { top, bottom } = button.getBoundingClientRect();
    const scroll = button.closest(".thread").getBoundingClientRect();
    return { top, bottom, viewTop: scroll.top, viewBottom: scroll.bottom, focused: document.activeElement === button };
  });
  const isVisible = ({ top, bottom, viewTop, viewBottom, focused }) =>
    focused && top >= viewTop && bottom <= viewBottom;
  await compactTrigger.evaluate(button => {
    const scroll = button.closest(".thread");
    scroll.scrollTop += button.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom + 16;
    button.focus({preventScroll:true});
  });
  const beforeResize = await focusGeometry();
  assert(isVisible(beforeResize), JSON.stringify(beforeResize));
  await page.keyboard.press("Enter");
  await compactClose.waitFor();
  await page.setViewportSize({width:390,height:520});
  await page.keyboard.press("Escape");
  await compactTrigger.waitFor();
  const returned = await focusGeometry();
  assert(isVisible(returned), "关闭后入口有焦点且不被裁切：" + JSON.stringify(returned));
  await page.waitForTimeout(375); // 异步图形重排时也不能把焦点推出对话视口
  const settled = await focusGeometry();
  assert(isVisible(settled), "完成重排后仍可见：" + JSON.stringify(settled));

  // 布局可能在首轮锚点恢复之后才变化：按住当前焦点，不依赖固定的收尾时长。
  await page.setViewportSize({width:390,height:845});
  await compactTrigger.evaluate(button => {
    const scroll = button.closest(".thread");
    scroll.scrollTop += button.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom + 16;
    button.focus({preventScroll:true});
  });
  await page.keyboard.press("Enter");
  await compactClose.waitFor();
  await page.keyboard.press("Escape");
  await compactTrigger.waitFor();
  await page.waitForTimeout(550);
  assert(isVisible(await focusGeometry()));
  await page.setViewportSize({width:390,height:520});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const late = await focusGeometry();
  assert(isVisible(late), "焦点未移走，迟到的重排也不应把入口推离视口：" + JSON.stringify(late));
  const viewport = page.locator(".thread");
  await page.mouse.move(35, 200);
  await page.mouse.wheel(0, -240);
  await page.waitForFunction(() => {
    const trigger = document.activeElement;
    return trigger?.hasAttribute("data-preview-trigger")
      && trigger.getBoundingClientRect().top >= document.querySelector(".thread").getBoundingClientRect().bottom;
  });
  const manuallyScrolled = await viewport.evaluate(el => el.scrollTop);
  await page.setViewportSize({width:390,height:530});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await viewport.evaluate(el => el.scrollTop), manuallyScrolled, "用户开始滚动后不抢阅读位置");

  await page.setViewportSize({width:1060,height:850});
  const trigger = experiment.getByRole("button",{name:"展开"});
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const anchor = () => page.locator(".thread").evaluate(thread => {
    const top = thread.getBoundingClientRect().top;
    const first = Array.from(thread.querySelectorAll("article[id^=msg-]")).find(el => el.getBoundingClientRect().bottom > top);
    return [first?.id, first ? Math.round(first.getBoundingClientRect().top - top) : null];
  });
  await editor.fill("试算后要继续问的草稿");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.evaluate(button => button.focus({preventScroll:true}));
  const before = await anchor();
  await page.keyboard.press("Enter");
  const pane = page.getByRole("complementary",{name:"收入敏感性试算 面板"});
  const sideSlider = pane.getByRole("slider",{name:"每月净增"});
  await sideSlider.waitFor();
  assert.equal(await sideSlider.getAttribute("aria-valuetext"),"6 万元");
  assert.equal(await predicted.count(),0,"同一组内容不能两边一起画");
  await sideSlider.press("ArrowRight");
  const sideSliderNode = await sideSlider.elementHandle();
  await page.setViewportSize({width:1340,height:850});
  await shot(page.locator(".resource-panel"),"05-主区试算展开");
  assert.equal(await sideSlider.getAttribute("aria-valuetext"),"7 万元");
  assert(await editor.isVisible(), "全宽预览仍保留意图输入");
  assert.equal(await sideSliderNode.evaluate(el => el.isConnected),true,"全宽没有重新挂载面板");

  assert.equal(await editor.inputValue(),"试算后要继续问的草稿");
  await pane.getByRole("button",{name:"收起",exact:true}).click();
  await slider.waitFor();
  await predicted.locator(".common-chart svg[role=img]").waitFor();
  assert.equal(await slider.getAttribute("aria-valuetext"),"7 万元");
  assert.equal(await editor.inputValue(),"试算后要继续问的草稿");
  await page.waitForFunction(([id, offset]) => {
    const thread = document.querySelector(".thread");
    const top = thread.getBoundingClientRect().top;
    const first = Array.from(thread.querySelectorAll("article[id^=msg-]")).find(el => el.getBoundingClientRect().bottom > top);
    // Capture rounds to a CSS pixel; after resize, browser subpixel
    // layout can round the same anchor to the neighbouring pixel.
    return first?.id === id && Math.abs(Math.round(first.getBoundingClientRect().top - top) - offset) <= 1;
  }, before);
  assert.equal((await anchor())[0],before[0],"关闭后恢复原消息与线程内偏移");
  assert(await trigger.evaluate(el => el === document.activeElement));
  console.log("PASS 组合图表：正文顺序、指标、双图、图表+表格、流程图、参数联动、展开/窄窗及焦点");
}

module.exports = { composition };
