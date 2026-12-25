const {openDiscoveries} = require("../support/discovery-view.cjs");
const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

async function discovery(page, { calls, request, restart, events, deliverDiscovery }) {
  page.setDefaultTimeout(15000);
  const box = page.getByRole("textbox", { name: "消息" });
  const panel = page.getByRole("complementary", { name: "发现", exact: true });
  const layout = page.locator(".layout");
  const chat = page.locator("#chat-pane");
  const history = chat.getByRole("region", { name: "连续对话" });
  const thread = chat.getByRole("region", { name: "当前回答" });
  const noPanel = async () => {
    await panel.waitFor({ state: "hidden" });
    assert.equal(await thread.locator(".discovery-panel").count(),0,"正文从不挂载发现面板");
    const c = await chat.boundingBox(), w = await layout.boundingBox();
    assert.ok(c && w && Math.abs(c.x - w.x) < 1 && Math.abs(c.width - w.width) < 1);
  };
  const send = async (question, answer) => {
    if (question !== null) await box.fill(question);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await box.press("Enter");
    await page.getByText(answer, { exact: true }).waitFor();
  };
  const timeline = async () => {
    const r = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(r.error, undefined);
    return r.result;
  };
  const wait = async (test) => {
    for (let i = 0; i < 100; i++) {
      const value = await test();
      if (value) return value;
      await new Promise(r => setTimeout(r, 120));
    }
    throw Error("等候发现记录超时");
  };
  const items = async () => (await timeline()).discovery.items;
  const writes = () => calls.filter(x => x.method === "chat.send").length;
  const headline = "CSS compatibility improves in Chromium";
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "值得看看", exact: true }).count(), 0, "彻底移除旧入口");
  await noPanel();

  const originalViewport = page.viewportSize();
  await page.setViewportSize({width:1024,height:640});
  const emptyList = page.getByRole("region",{name:"发现列表",exact:true});
  const emptyHeading = emptyList.getByRole("heading",{name:"发现",exact:true});
  const beforeEmpty = writes();
  for (const colorScheme of ["light","dark"]) {
    await page.emulateMedia({colorScheme});
    await box.fill("打开发现");
    await box.press("Enter");
    await emptyHeading.waitFor();
    assert.equal(await emptyList.getByRole("status").textContent(), "暂无新发现");
    const appearance = await emptyHeading.evaluate(el=>{
      const style = getComputedStyle(el);
      const status = el.parentElement.querySelector("[role=status]");
      const title = el.getBoundingClientRect();
      return {
        focused: el===document.activeElement,
        width:title.width, parentWidth:el.parentElement.clientWidth,
        size:parseFloat(style.fontSize), radius:parseFloat(style.borderTopLeftRadius),
        outline: parseFloat(style.outlineWidth), outlineStyle:style.outlineStyle,
        gap:status.getBoundingClientRect().top-title.bottom,
        statusSize:parseFloat(getComputedStyle(status).fontSize),
      };
    });
    assert(appearance.focused && appearance.width < appearance.parentWidth / 2 &&
      appearance.outline >= 2 && appearance.outlineStyle === "solid" && appearance.radius >= 6,
      "空发现保留圆角且收窄的可见标题焦点：" + JSON.stringify(appearance));
    assert(appearance.size >= 24 && appearance.statusSize >= 16 && appearance.gap >= 8,
      "空发现保留页面标题层级与说明留白：" + JSON.stringify(appearance));
    await page.keyboard.press("Escape");
    await emptyList.waitFor({state:"detached"});
    assert(await box.evaluate(el=>el===document.activeElement),"退出空发现回到原输入");
  }
  assert.equal(writes(),beforeEmpty,"打开或退出空发现不提交模型请求");
  console.log("PASS 1024×640 明暗空发现：标题层级、圆角焦点与键盘返回");
  await page.emulateMedia({colorScheme:null});
  if (originalViewport) await page.setViewportSize(originalViewport);

  await send("帮我分析浏览器 CSS 兼容性，我在做一个交互网页。", "可以从 CSS 属性、浏览器版本和回退样式三方面检查。");
  const change = await wait(async () => (await items()).find(item => item.kind === "change" && item.title === headline));
  assert.match(change.source.url, /^https:\/\/(?:example|other)\.test\/css-compat$/);
  assert.ok(change.source.time);
  assert.equal((await items()).filter(item => item.kind === "change").length, 1, "合并两处报道，滤掉无关新闻");
  assert.equal((await timeline()).background?.length ?? 0, 0, "推断兴趣不登记长期任务");
  assert.equal(events.filter(x => x.name === "reminder").length, 0);

  const notice = page.getByRole("region", { name: "新发现", exact: true });
  assert.equal(await notice.isVisible(), false, "交付推荐前不出现浮卡");
  // Build a long reading surface without relying on the model or changing the fixture's recommendation.
  const originalHeight = await thread.evaluate(el => {
    const article = el.querySelector("article[data-result='answer']");
    const height = article.style.minHeight;
    article.style.minHeight = `${el.clientHeight * 4}px`;
    el.scrollTop = el.scrollHeight;
    return height;
  });
  await box.fill("浮卡验收：原草稿");
  const bottomOffset = () => thread.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  const beforeArrival = await bottomOffset();
  await deliverDiscovery();
  await notice.getByText(headline, { exact: true }).waitFor();
  assert.equal(await notice.getByRole("button", { name: /^查看 \d+ 条发现$/ }).count(), 1);
  assert.equal(await page.getByRole("dialog").count(), 0, "发现提醒不是确认弹窗");
  assert.equal(await page.getByRole("button",{name:/^发现 \d+$/}).count(),0,"浮卡出现时工具栏无重复计数");
  assert.equal(await panel.count(),0,"浮卡出现时正文无重复列表");
  await page.waitForFunction(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 2, await thread.elementHandle());
  assert.ok(Math.abs(await bottomOffset() - beforeArrival) <= 2, "推荐抵达后留在原阅读位置");
  assert.ok(await thread.evaluate(el => el.scrollTop) > 100);
  const toolbarBounds = await page.locator(".toolbar").boundingBox();
  const noticeBounds = await notice.boundingBox();
  const composerBounds = await box.boundingBox();
  assert.ok(toolbarBounds && noticeBounds && composerBounds);
  assert.ok(noticeBounds.y >= toolbarBounds.y + toolbarBounds.height - 2 &&
    noticeBounds.y + noticeBounds.height < composerBounds.y,
    "长回答底部仍可看见浮卡，浮卡不进入工具栏或输入区");
  assert.ok(await box.evaluate(el => document.activeElement === el), "浮卡不抢输入焦点");
  const wide = page.viewportSize();
  await page.setViewportSize({width: 420, height: 760});
  const narrow = await notice.boundingBox();
  const gear = await page.getByRole("button",{name:"设置",exact:true}).boundingBox();
  assert.ok(gear && narrow && gear.y + gear.height < narrow.y && gear.x + gear.width < 420,
    "窄窗的发现浮卡不遮住右上角设置");
  assert.ok(narrow && narrow.x >= 8 && narrow.x + narrow.width <= 412, "窄窗浮卡两侧仍留空");
  await page.setViewportSize(wide);
  await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const closeNotice = notice.getByRole("button", { name: "关闭发现提示", exact: true });
  await box.focus();
  await closeNotice.focus();
  const scrollBefore = await thread.evaluate(el => [el.scrollTop,el.scrollHeight,el.clientHeight]);
  await closeNotice.press("Enter");
  await notice.waitFor({ state: "hidden" });
  assert.ok(await box.evaluate(el => document.activeElement === el),
    "键盘关闭浮卡后应回到原输入框，而不是丢失焦点");
  const scrollAfter = await thread.evaluate(el => [el.scrollTop,el.scrollHeight,el.clientHeight]);
  assert.ok(Math.abs(scrollAfter[0]-scrollBefore[0])<=2 && Math.abs(scrollAfter[1]-scrollBefore[1])<=2,
    `收起不改变阅读位置和正文高度：${JSON.stringify({scrollBefore,scrollAfter})}`);
  assert.equal(await box.inputValue(), "浮卡验收：原草稿");
  await page.getByRole("button", { name: /^发现 \d+$/ }).waitFor();
  assert.ok((await items()).some(item => item.id === change.id), "收起浮卡不等于忽略");
  await thread.evaluate((el, height) => {
    el.querySelector("article[data-result='answer']").style.minHeight = height;
  }, originalHeight);
  await box.clear();

  const before = writes();
  await box.fill("查看后台任务");
  await box.press("Enter");
  const background = page.getByRole("region", {name:"后台任务", exact:true});
  await background.getByText(/还没有后台任务/).waitFor();
  await panel.waitFor({state:"detached"});
  assert.equal(writes(), before, "打开后台任务只切换工作区");
  await page.getByRole("button", { name: "返回对话", exact: true }).first().click();
  await thread.waitFor();
  assert.equal(await panel.count(),0);
  assert.ok((await items()).some(x => x.id === change.id), "工作台开合不忽略发现");
  assert.equal(await notice.isVisible(), false, "切换工作台后不会重新弹出同一批发现");
  await box.fill("正在编辑的内容");
  const toolbarEntry = page.getByRole("button",{name:/^发现 \d+$/});
  await toolbarEntry.press("Enter");
  await panel.waitFor();
  const discoveryList=page.getByRole("region",{name:"发现列表",exact:true});
  assert.equal(await notice.count(),0);
  assert.equal(await toolbarEntry.count(),0,"浏览列表时工具栏也不会重复显示计数");
  assert.equal(await thread.locator(".discovery-panel").count(),0);
  assert(await discoveryList.getByRole("heading",{name:"发现",exact:true}).evaluate(el=>el===document.activeElement));
  const row = panel.getByRole("button", { name: `深入研究：${headline}`, exact: true });
  await row.waitFor();
  assert.equal(await row.isDisabled(), true);
  assert.equal(await box.inputValue(), "正在编辑的内容");
  assert.equal(writes(), before);
  await box.clear();
  await panel.waitFor();
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const card = await panel.boundingBox(), firstChat = await chat.boundingBox();
  assert.ok(card && firstChat && card.x > 0 && firstChat.x === 0, "发现列表居中于主区");
  assert(await panel.evaluate(el => el.closest("[aria-label='发现列表']")), "发现只属于主动进入的列表");
  const inspect = scope => scope.getByRole("button", {name:`查看发现：${headline}`, exact:true});
  const detail = page.getByRole("region", {name:"发现详情", exact:true});
  const heading = detail.getByRole("heading", {name:headline, exact:true});
  async function checkDetailReturn(scope) {
    await inspect(scope).press("Enter");
    await heading.waitFor();
    assert(await heading.evaluate(el=>el===document.activeElement),"键盘打开发现详情后焦点应落在标题");
    if (change.source?.time) {
      const publication = detail.locator("time");
      await publication.waitFor();
      assert.equal(await publication.getAttribute("datetime"),change.source.time,
        "切到详情后仍保留来源日期");
      await businessShot(page,"W03","discovery-dated-detail");
    }
    await page.keyboard.press("Escape");
    await inspect(scope).waitFor();
    assert(await inspect(scope).evaluate(el=>el===document.activeElement),"离开发现详情后回到原推荐卡");
  }
  await checkDetailReturn(discoveryList);
  const evidenceLink = discoveryList.getByRole("link",{name:`查看来源：${headline}`,exact:true});
  const sourcePreview = page.getByRole("complementary",{name:"网页预览",exact:true});
  await evidenceLink.focus();
  await evidenceLink.press("Enter");
  await sourcePreview.waitFor({timeout:3500}).catch(()=>assert.fail("在发现列表直接打开来源，网页预览必须显示"));
  await page.waitForFunction(url=>window.__nativePreviewOps.some(operation=>operation.action==="open" && operation.url===url), change.source.url);
  await sourcePreview.getByRole("button",{name:"收起",exact:true}).press("Enter");
  await evidenceLink.waitFor();
  assert(await evidenceLink.evaluate(el=>el===document.activeElement),"收起来源回到发现列表中的原链接");
  assert.equal(calls.filter(call=>call.method==="browser.open").length,0);
  await page.keyboard.press("Escape");
  await thread.waitFor();
  await toolbarEntry.waitFor();
  assert(await toolbarEntry.evaluate(el=>el===document.activeElement),"分开的列表退出时回到工具栏");
  assert.equal(writes(), before, "查看发现不提交问题");
  await box.fill("打开发现");
  await box.press("Enter");
  await discoveryList.waitFor();
  assert.equal(writes(),before,"口头打开同一列表无需模型请求");
  async function checkVisualOrder() {
    await page.waitForFunction(el => {
      const title = el.querySelector("h4"), label = el.querySelector("h2"), action = el.querySelector(".discovery-fill");
      if (!title || !label || !action) return false;
      const start = title.getBoundingClientRect().left;
      return [label, action].every(node => Math.abs(node.getBoundingClientRect().left - start) <= 1);
    }, await panel.elementHandle(), {timeout:3500});
    const visual = await panel.evaluate(el => {
      const style = selector => getComputedStyle(el.querySelector(selector));
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const toLuminance = color => {
        const rgb = color.match(/[0-9.]+/g).slice(0, 3).map(v => Number(v) / 255);
        return rgb.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      };
      const background = getComputedStyle(el).backgroundColor;
      const contrast = color => {
        const sorted = [toLuminance(color), toLuminance(background)].sort((a, b) => b - a);
        return (sorted[0] + .05) / (sorted[1] + .05);
      };
      return {
        title: parseFloat(style("h4").fontSize), sectionTitle: parseFloat(style("h2").fontSize),
        meta: parseFloat(style("small").fontSize),
        inset: rect("h4").left, labelInset: rect("h2").left, actionInset: rect(".discovery-fill").left,
        crossGroup: rect(".discovery-group + .discovery-group h3").top - rect(".discovery-group .discovery-actions").bottom,
        withinGroup: rect(".discovery-copy p").top - rect("h4").bottom,
        actionY: rect(".discovery-fill").top - rect(".discovery-actions .discovery-ignore").top,
        contrasts: [style("h4").color, style("small").color, style(".discovery-fill").color].map(contrast),
        tint: background !== getComputedStyle(document.documentElement).backgroundColor,
        sources: el.querySelectorAll('section[aria-label="可以试试"] small').length,
      };
    });
    assert.ok(visual.sectionTitle > visual.title && visual.title > visual.meta, "发现卡的三层字号需要清楚区分");
    assert.ok(visual.tint && visual.withinGroup < visual.crossGroup, "工作台底色与组间留白需要区别于正文");
    assert.ok(Math.abs(visual.inset - visual.labelInset) <= 1 && Math.abs(visual.inset - visual.actionInset) <= 1);
    assert.ok(Math.abs(visual.actionY) < 1 && visual.sources === 0);
    assert.ok(visual.contrasts.every(value => value >= 4.5), `亮暗色标题、来源及主动作均需可读：${visual.contrasts.join(", ")}`);
  }
  const settleVisual = () => panel.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(el.getAnimations({ subtree: true })
      .filter(animation => Number.isFinite(animation.effect?.getTiming().iterations)).map(animation => animation.finished));
  });
  await settleVisual();
  await checkVisualOrder();
  await panel.scrollIntoViewIfNeeded();
  await businessShot(page, "W01", "discovery-list");
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await box.blur();
    await page.screenshot({ path: path.join(evidence, "discovery-desktop.png") });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await settleVisual();
  await checkVisualOrder();
  if (evidence) await page.screenshot({ path: path.join(evidence, "discovery-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 420, height: 760 });
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 421);
  if (evidence) await page.screenshot({ path: path.join(evidence, "discovery-narrow.png") });
  await inspect(discoveryList).press("Enter");
  await detail.getByRole("button", {name:"深入研究", exact:true}).press("Enter");
  await noPanel();
  await detail.waitFor({state:"hidden"});
  assert.equal(await box.inputValue(), change.draft);
  await page.waitForFunction(el => el === document.activeElement, await box.elementHandle());
  assert.equal(writes(), before, "详情进入研究只填草稿，不回到发现列表");
  await box.clear();
  await openDiscoveries(page);
  await row.waitFor();
  assert.ok((await items()).some(item => item.id === change.id), "取消草稿后原发现仍可处理");
  const others = (await items()).filter(item => item.id !== change.id).map(item => item.id);
  await row.focus();
  await row.press("Enter");
  await noPanel();
  assert.ok((await box.inputValue()).includes(change.source.url));
  assert.equal(writes(), before, "选择只写草稿");
  await box.fill(change.draft + " 请简短说明。");
  await page.reload();
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  assert.equal(await box.inputValue(), change.draft + " 请简短说明。");
  if (evidence) await page.screenshot({path:path.join(evidence,"research-draft.png")});
  await send(null, "我已收到你选择核查的发布。");
  await wait(async () => !(await items()).some(item => item.id === change.id));
  assert.equal(calls.filter(x=>x.method==="chat.send").at(-1).params.discovery_id,change.id);
  const remaining = await items();
  assert.ok(others.every(id => remaining.some(item => item.id === id)), "仅收起提交的发现，其他保留");
  await page.reload();
  await openDiscoveries(page);
  assert.equal(await row.count(),0,"已处理发现刷新后不复现");
  await page.keyboard.press("Escape");

  await send("我正在设计一个网页的交互流程，先给我一些建议", "先明确网页的用途与可操作范围。");
  const capability = await wait(async () => (await items()).find(item => item.kind === "capability"
    && /网页/.test(item.title)));
  await openDiscoveries(page);
  await panel.getByRole("heading", { name: "可以试试", exact: true }).waitFor();
  await panel.getByRole("button", { name: `填入问题：${capability.title}`, exact: true }).click();
  assert.ok((await box.inputValue()).length > 0);
  assert.equal(writes(), before + 2);
  assert.ok((await items()).some(item => item.id === capability.id), "点击本身不算用过");
  await businessShot(page, "W02", "recommendation-filled-draft");
  await send("试着生成这个网页，看看能不能保存。", "第一次没有保存网页。");
  assert.ok((await items()).some(item => item.id === capability.id), "生成失败不能记录为用过");
  await send("直接帮我生成一个网页，里面有一个操作按钮。", "本轮网页已经生成。");
  assert.ok((await items()).some(item => item.id === capability.id), "已显示能力只在忽略后收起");
  await openDiscoveries(page);
  await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
  await noPanel();

  await restart();
  await send("接着讨论可操作的网页交互，但先不用做文件。", "可以继续完善网页交互。");
  assert.ok(!(await items()).some(item => item.kind === "capability" && /网页/.test(item.title)),
    "真实核心重启后已使用能力仍不做入门推荐");
  // 缓存已有真实 RSS 解析的条目；单词误配不能靠“不采集”碰巧通过。
  await send("换个话题：first、plan", "这些单词没有说明具体关注对象。");
  assert.equal((await items()).filter(item => item.kind === "change").length, 0,
    "first、非停词 plan 及旧 CSS 话题均不能生成无关新闻");
  await page.setViewportSize({ width: 1320, height: 860 });
  await send("换个话题，我想研究 incremental bundling 在构建链里怎么用。", "增量打包的关键是识别受影响模块。");
  const novel = await wait(async () => (await items()).find(item => item.title === "Incremental bundling lands in Rivet"));
  assert.equal(novel.title, "Incremental bundling lands in Rivet");
  assert.match(novel.reason, /incremental bundling/);
  assert.match(novel.draft, /核实.*变化/);
  assert.match(novel.source.url, /^https:\/\/(?:example|other)\.test\/incremental$/);
  const writesBeforeNovelClick = writes();
  await openDiscoveries(page);
  await panel.getByRole("button", { name: `深入研究：${novel.title}`, exact: true }).click();
  assert.equal(await box.inputValue(), novel.draft, "草稿忠实保留主题和可信来源，保持可编辑");
  assert.equal(writes(), writesBeforeNovelClick);
  // Entering this command replaces the text the user types over. Test the
  // unchanged draft across preview open/close and return, not across fill().
  await box.fill("查看连续对话");
  await box.press("Enter");
  await history.waitFor();
  await box.fill(novel.draft);
  const file = history.getByRole("button", {name:"打开预览：discovery-check",exact:true});
  assert.equal(await page.locator("aside.resource-panel:not([hidden])").count(), 0, "推荐不主动展开新内容");
  await file.click();
  const preview = page.getByRole("complementary", { name: /discovery-check\.html 资源面板/ });
  await preview.waitFor();
  await panel.waitFor({ state: "hidden" });
  await preview.getByRole("button", { name: "收起", exact: true }).click();
  await history.waitFor();
  assert.equal(await panel.isVisible(), false, "历史记录不嵌入发现卡");
  assert.equal(await box.inputValue(), novel.draft);
  await page.getByRole("button", {name:"返回现场",exact:true}).click();
  await thread.waitFor();
  assert.equal(await panel.count(),0);
  assert.equal(await box.inputValue(), novel.draft);
  await thread.evaluate(el => {
    const first = el.querySelector("article[id^='msg-']");
    const viewport = el.getBoundingClientRect();
    if (first) el.scrollTop += first.getBoundingClientRect().top - viewport.top + 6;
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const reading = () => thread.evaluate(el => {
    const top = el.getBoundingClientRect().top;
    const a = [...el.querySelectorAll("article[id^='msg-']")].find(m => m.getBoundingClientRect().bottom > top);
    return {id: a?.id, offset: a?.getBoundingClientRect().top - top};
  });
  const anchor = await reading();
  assert.ok(anchor.id, "测试必须先定位一条可见消息");
  await openDiscoveries(page);
  const rows = panel.locator("[data-discovery-item]");
  assert.equal(await rows.count(),3);
  const dropped = await rows.first().getAttribute("data-discovery-item");
  await rows.first().getByRole("button",{name:/^忽略：/}).click();
  await page.waitForFunction(id=>!document.querySelector(`[data-discovery-item="${CSS.escape(id)}"]`),dropped);
  await businessShot(page,"W03","discovery-after-one");
  assert.ok((await items()).length <= 3 && !(await items()).some(item=>item.id===dropped));
  if (evidence) await page.screenshot({path:path.join(evidence,"discovery-before-ignore.png")});
  await panel.getByRole("button", { name: "全部忽略", exact: true }).evaluate(button => button.click());
  await noPanel();
  await page.waitForFunction(el => document.activeElement === el, await box.elementHandle());
  assert.equal(await box.inputValue(), novel.draft);
  assert.equal((await reading()).id, anchor.id, "整栏消失后仍在原消息");
    const after = await reading();
  assert.ok(Math.abs(after.offset - anchor.offset) <= 2, `清空发现后保持阅读偏移：${JSON.stringify({anchor,after})}`);
  assert.equal((await items()).length, 0, "被限流的候选不会立刻补上");
  if (evidence) await page.screenshot({ path: path.join(evidence, "discovery-all-ignored.png") });
  await businessShot(page, "W03", "all-ignored");
  await restart();
  await noPanel();
  assert.equal((await items()).length, 0, "被忽略后刷新和重启都不回来");
  const freshTopic = "换个话题，我想研究 browser isolation 的适用场景。";
  await box.fill(freshTopic);
  await page.locator('button[aria-label="发送"]:enabled').waitFor();
  await box.press("Enter");
  await thread.getByText("浏览器隔离适合分开不互信的内容。", { exact: true }).waitFor();
  const singleton = await wait(async () => (await items()).find(item => item.title.startsWith("Browser isolation")));
  await openDiscoveries(page);
  await panel.getByRole("button", { name: `忽略：${singleton.title}`, exact: true }).click();
  await noPanel();
  assert.equal((await items()).length, 0);
  assert.equal(events.filter(x => x.name === "reminder").length, 0);
  console.log("PASS 发现浮卡/工具栏/列表互斥、忽略与刷新、焦点和阅读锚点、来源预览和草稿");
}
module.exports = { discovery };
