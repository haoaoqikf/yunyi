const {expandFigure} = require("../support/figure-menu.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

async function readingPolish(page, calls) {
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const wide = {width:1440,height:960};
  const narrow = {width:390,height:845};
  await page.setViewportSize(wide);
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const input = page.getByRole("textbox",{name:"消息"});
  const answer = page.locator('article[data-author="assistant"][id^="msg-"]');
  async function ask(text) { await input.fill(text); await input.press("Enter"); }
  async function capture(name) {
    if (!evidence) return;
    fs.mkdirSync(evidence,{recursive:true});
    await page.screenshot({path:path.join(evidence,`${name}.png`),animations:"disabled"});
  }
  const readBackground = () => page.locator(".layout").evaluate(node => getComputedStyle(node).backgroundImage);
  const material = await readBackground();
  assert.match(material, /94% 76% at -10% -13%/, "浅色主光从左上窗外进入");
  assert.match(material, /linear-gradient\(156deg/, "珍珠白底色保持为静态渐变");
  await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
  const darkMaterial = await readBackground();
  assert.match(darkMaterial, /56% 52% at 0% -8%/, "深色沿用原背景");
  assert.match(darkMaterial, /linear-gradient\(164deg/);
  await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });
  assert.equal(await readBackground(), material, "手动浅色覆盖系统深色");
  await page.emulateMedia({forcedColors:"active"});
  assert.equal(await readBackground(), "none", "高对比度只显示系统底色");
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce", forcedColors:"none"});
  await page.evaluate(() => { delete document.documentElement.dataset.appearance; });
  await capture("01-start");
  await ask("帮我看看这周的专注时间");
  const report = answer.filter({hasText:"周五专注时间最长"}).last();
  const chart = report.getByRole("figure",{name:"专注时间",exact:true});
  await chart.locator(".plot svg").waitFor();
  await report.getByRole("heading",{name:"周五专注时间最长"}).waitFor();
  assert.equal(await report.locator(".meta time").count(), 0);
  const edges = await report.evaluate(article => {
    const b = article.querySelector(".body").getBoundingClientRect();
    const figure = article.querySelector("figure");
    const f = figure.getBoundingClientRect();
    const frame = figure.closest(".panel").getBoundingClientRect();
    const c = document.querySelector(".composer").getBoundingClientRect();
    return {contentWidth:b.width, cardWidth:frame.width, center:(frame.x+frame.right-b.x-b.right)/2,
      inside:f.x >= frame.x && f.right <= frame.right, input:c.x-b.x, page:document.documentElement.scrollWidth, view:innerWidth};
  });
  assert.equal(edges.contentWidth, 736);
  assert(edges.cardWidth===880 && Math.abs(edges.center)<=1
    && edges.inside && Math.abs(edges.input)<=1 && edges.page<=edges.view,JSON.stringify(edges));
  const glassOn = await page.evaluate(() => ({
    input: getComputedStyle(document.querySelector(".composer")).backdropFilter,
    plot: getComputedStyle(document.querySelector(".panel")).backdropFilter,
    preference: matchMedia("(prefers-reduced-transparency: no-preference)").matches,
    focused: document.querySelector(".composer").getBoundingClientRect().bottom <= innerHeight,
  }));
  assert(glassOn.focused && glassOn.plot === "none", "悬浮输入在窗口内，滚动卡片不用实时模糊");
  if (glassOn.preference) assert.match(glassOn.input, /^blur\(/);
  await capture("02-normal-dialogue");
  const originalFigure = await chart.elementHandle();
  await expandFigure(chart);
  const preview = page.locator(".resource-panel[data-figure]");
  await preview.waitFor();
  assert.equal(await page.locator(".layout").getAttribute("data-content-mode"),"expanded");
  await originalFigure.waitForElementState("visible");
  assert(await originalFigure.evaluate(el => Boolean(el.closest(".resource-panel:not([hidden])"))), "展开应移动同一图表实例");
  assert(await input.isVisible());
  assert.equal(await page.getByRole("region", {name:"当前回答"}).count(), 0);
  await capture("03-shared-preview");
  await preview.getByRole("button",{name:"收起",exact:true}).click();
  await chart.waitFor();
  assert(await originalFigure.evaluate(el => Boolean(el.closest(".thread"))), "收起应把原图归还正文");
  assert.equal(await page.locator(".layout").getAttribute("data-content-mode"),"inline");
  await ask("对比这几家供应商的报价和交付");
  const label = "项目报价对照";
  const table = page.getByRole("table",{name:label,exact:true});
  await table.waitFor();
  if (process.env.YUNYI_VERIFY_INLINE_TABLE === "1") {
    const modelCalls = calls.filter(call=>call.method==="chat.send").length;
    await ask("打开这个表格");
    const expandedTable = page.locator('.resource-panel[data-figure]:visible');
    await expandedTable.getByRole("table",{name:label,exact:true}).waitFor();
    assert.equal(calls.filter(call=>call.method==="chat.send").length,modelCalls);
    assert(calls.some(call=>call.method==="panel.open_table"));
    await expandedTable.getByRole("button",{name:"收起",exact:true}).click();
    await table.waitFor();
    { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
    await page.getByRole("button",{name:/打开表格：报价对照/}).click();
    await expandedTable.getByRole("table",{name:label,exact:true}).waitFor();
    assert.equal(calls.filter(call=>call.method==="chat.send").length,modelCalls);
    console.log("PASS 直开展开已登记内置表格，历史可回看，不重生成");
    return;
  }
  await table.getByRole("button",{name:"报价（万元）",exact:true}).click();
  assert.match(await table.getByRole("row").nth(1).innerText(), /新桥建设.*−12\.5/s,
    "数学负号不能把金额退化成文字排序，最小的负金额必须排第一");
  assert.match(await table.getByRole("row").nth(2).innerText(), /远海工程.*-1\.5/s);
  await table.getByRole("button",{name:"报价（万元）",exact:true}).click();
  assert.match(await table.getByRole("row").nth(1).innerText(),/西湖运维/);
  await capture("04-table-wide");
  const wideSupplier = table.getByRole("row",{name:/滨浦工程/});
  await wideSupplier.focus();
  assert(await wideSupplier.evaluate(el=>el===document.activeElement));
  await page.setViewportSize(narrow);
  await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
  const records = page.getByRole("region",{name:label,exact:true});
  await records.waitFor();
  assert.equal(await table.count(), 0, "隐藏的宽表不能重复进入无障碍树");
  assert.match(await records.locator("li").first().locator(".disclosure-trigger").innerText(),/西湖运维/);
  assert.match(await records.locator("li").last().locator(".disclosure-trigger").innerText(), /新桥建设.*−12\.5/s);
  const quotes = records.locator("li").filter({hasText:"滨浦工程"});
  const trigger = quotes.locator(".disclosure-trigger");
  await page.waitForFunction(trigger=>trigger===document.activeElement, await trigger.elementHandle(), {timeout:3500})
    .catch(() => assert.fail("从宽表缩成记录时，键盘焦点随对应供应商记录移动"));
  await page.setViewportSize(wide);
  await page.waitForFunction(row=>row===document.activeElement, await wideSupplier.elementHandle(), {timeout:3500})
    .catch(() => assert.fail("重新变宽时，焦点回到同一供应商宽表行"));
  const beforeResizeDraft = "这条草稿保持键盘焦点";
  await input.fill(beforeResizeDraft);
  await page.setViewportSize(narrow);
  await trigger.waitFor();
  assert(await input.evaluate(el=>el===document.activeElement), "编辑器焦点不因表格重排被夺走");
  assert.equal(await input.inputValue(),beforeResizeDraft);
  await trigger.press("Enter");
  await quotes.getByText("厂门交货，不含安装服务且保留完整验收条款",{exact:true}).waitFor();
  assert(await trigger.evaluate(element=>element.matches(":focus-visible")));
  assert(await records.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await capture("05-table-compact");
  await quotes.getByRole("button",{name:"选择这条记录",exact:true}).click();
  await page.getByRole("button",{name:"移除界面焦点"}).filter({hasText:"滨浦工程"}).waitFor();
  await ask("核对我选中的报价");
  await answer.getByText("已核对选中的报价。",{exact:true}).waitFor();
  const sent = calls.findLast(entry => entry.method === "chat.send");
  assert.match(JSON.stringify(sent), /滨浦工程.*厂门交货/);
  console.log("PASS 阅读列、预览、长表窄态、表格共用排序、键盘展开、选行追问");

  await page.setViewportSize(wide);
  await ask("给我一份完整的长篇说明");
  const long = answer.filter({hasText:"长回复验收结束。"}).last();
  await long.waitFor();
  const timeline = page.locator(".thread");
  const scroller = await timeline.elementHandle();
  const atBottom = () => page.waitForFunction(el => el.scrollHeight - el.scrollTop - el.clientHeight <= 2, scroller,
    {timeout:3500});
  await atBottom();
  await page.setViewportSize({width:wide.width,height:610});
  await atBottom();
  await page.setViewportSize(narrow);
  await atBottom();
  await page.setViewportSize(wide);
  await atBottom();

  const paragraph = long.locator(".markdown > p").filter({hasText:/^第 8 段。/});
  const handle = await paragraph.elementHandle();
  const atParagraph = () => page.waitForFunction(p => {
    const el = p.closest(".thread");
    return Math.abs(p.getBoundingClientRect().top - el.getBoundingClientRect().top - 8) <= 2;
  }, handle, {timeout:3500});
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await paragraph.evaluate(p => {
    const el = p.closest(".thread");
    el.scrollTop += p.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
  });
  await atParagraph();
  await settled();
  for (const size of [narrow, wide]) {
    await page.setViewportSize(size);
    await atParagraph();
    await settled();
  }
  const superTall = await timeline.evaluate(el => el.scrollHeight + 250);
  await page.setViewportSize({width:wide.width,height:superTall});
  await page.waitForFunction(el => el.scrollTop === 0 && el.scrollHeight <= el.clientHeight,
    scroller, {timeout:3500});
  await settled();
  await page.setViewportSize(wide);
  await atParagraph();
  // Stop inside a paragraph, not merely at its heading. Preserve the same
  // character through a width change that moves it to a different line.
  await page.setViewportSize(narrow);
  await atParagraph();
  const line = await paragraph.evaluateHandle(async p => {
    const el = p.closest(".thread");
    const hit = document.caretRangeFromPoint;
    if (!hit) throw Error("验收需要 Chromium 的字行命中接口");
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        document.caretRangeFromPoint = hit;
        reject(new Error("滚动停稳后未定位当前正文行"));
      }, 3000);
      document.caretRangeFromPoint = function (...args) {
        const range = hit.apply(this, args);
        const box = range?.getBoundingClientRect();
        if (box?.height && p.contains(range.startContainer) && box.top <= args[1] && box.bottom >= args[1]) {
          clearTimeout(timeout);
          document.caretRangeFromPoint = hit;
          resolve({range, offset:box.top - el.getBoundingClientRect().top});
        }
        return range;
      };
      const height = parseFloat(getComputedStyle(p).lineHeight);
      el.scrollTop += p.getBoundingClientRect().top - el.getBoundingClientRect().top + height * 4 + 2;
    });
  });
  await page.setViewportSize(wide);
  await page.waitForFunction(saved => Math.abs(saved.range.getBoundingClientRect().top
    - document.querySelector(".thread").getBoundingClientRect().top - saved.offset) <= 2, line,
    {timeout:3500});
  await line.dispose();
  console.log("PASS 窗口缩放保留最新答复底部、长回复中的阅读位置及临时无滚动条恢复");
  const pdfScript = path.resolve(__dirname, "../support/seed-resources.py");
  const pdfBytes = execFileSync(process.env.YUNYI_TEST_PYTHON || "python", ["-c",
    "import runpy,sys; sys.stdout.buffer.write(runpy.run_path(sys.argv[1])['pdf_three_pages']())", pdfScript]);
  await page.locator('input[type=file][accept*="csv"]').setInputFiles([
    { name:"销售.csv", mimeType:"text/csv", buffer:Buffer.from("地区,销售额,关联材料,材料页码\n华东,120,凭证.pdf,2\n华北,80,凭证.pdf,1\n") },
    { name:"凭证.pdf", mimeType:"application/pdf", buffer:pdfBytes },
  ]);
  await page.getByRole("button", {name:"移除 销售.csv"}).waitFor();
  await ask("打开这份 CSV 的分析");
  const work = page.getByRole("region", {name:"数据分析工作空间"});
  await work.getByText(/销售.csv.*2 \/ 2 行/).first().waitFor();
  await page.setViewportSize({width:1800,height:960});
  const analysisTable = work.getByRole("table", {name:"分析结果",exact:true});
  const inspectRow = async region => {
    const wideRow = analysisTable.getByRole("row",{name:new RegExp(region)});
    const button = wideRow.getByRole("button",{name:"核对",exact:true});
    if (await button.isVisible()) { await button.press("Enter"); return; }
    const compact = work.getByRole("region",{name:"分析结果",exact:true})
      .locator("li").filter({hasText:region});
    await compact.locator(".disclosure-trigger").waitFor();
    if (await compact.locator(".disclosure-trigger").getAttribute("aria-expanded") !== "true") {
      await compact.locator(".disclosure-trigger").press("Enter");
    }
    await compact.getByRole("button",{name:"核对",exact:true}).press("Enter");
  };
  await inspectRow("华东");
  await work.getByRole("button",{name:"收起原始依据",exact:true}).click();
  const csvWideRow = name => analysisTable.getByRole("row",{name:new RegExp(name)});
  const csvWideCheck = name => csvWideRow(name).getByRole("button",{name:"核对",exact:true});
  assert.equal(await csvWideCheck("华东").getAttribute("aria-pressed"),"true",
    "普通 CSV 的宽表必须暴露当前正在核对的行");
  assert.equal(await csvWideRow("华东").getAttribute("data-selected"),"true");
  assert.equal(await csvWideCheck("华北").getAttribute("aria-pressed"),"false");
  await inspectRow("华东");
  const evidencePane = work.getByRole("region", {name:"分析依据",exact:true});
  const eastEvidence = evidencePane.getByRole("button",{name:/凭证.pdf.*第 2 页/});
  await eastEvidence.press("Enter");
  assert.equal(await eastEvidence.getAttribute("aria-expanded"),"true");
  await inspectRow("华东");
  assert.equal(await eastEvidence.getAttribute("aria-expanded"),"true","同一条依据保留展开状态");
  await inspectRow("华北");
  await work.getByRole("button",{name:"收起原始依据",exact:true}).click();
  assert.equal(await csvWideCheck("华东").getAttribute("aria-pressed"),"false");
  assert.equal(await csvWideRow("华东").getAttribute("data-selected"),null);
  assert.equal(await csvWideCheck("华北").getAttribute("aria-pressed"),"true");
  assert.equal(await csvWideRow("华北").getAttribute("data-selected"),"true");
  await inspectRow("华北");
  const currentSource = evidencePane.getByRole("button",{name:/凭证.pdf.*第 1 页/});
  assert.equal(await currentSource.getAttribute("aria-expanded"),"false","切换到不同页的依据不能继承展开状态");
  await currentSource.press("Enter");
  assert.equal(await currentSource.getAttribute("aria-expanded"),"true");
  await page.setViewportSize(narrow);
  await page.getByRole("group",{name:"查看内容"}).getByRole("button",{name:"分析结果",exact:true}).click();
  const northRecord = work.locator(".structured-csv-records li").filter({hasText:"华北"});
  const northSummary = northRecord.locator(".disclosure-trigger");
  if (await northSummary.getAttribute("aria-expanded")!=="true") await northSummary.press("Enter");
  const currentEvidenceRow = northRecord.getByRole("button",{name:"核对",exact:true});
  assert.equal(await currentEvidenceRow.getAttribute("aria-pressed"),"true",
    "转窄窗后保留同一核对行，不必重新选择");
  await currentEvidenceRow.press("Enter");
  const evidenceTab = page.getByRole("group",{name:"查看内容"}).getByRole("button",{name:"分析依据",exact:true});
  assert.equal(await evidenceTab.getAttribute("aria-pressed"),"true",
    "窄窗已核对同一行时，再按核对应该打开该行依据，而不是留在分析结果");
  await currentSource.waitFor();
  assert.equal(await currentSource.getAttribute("aria-expanded"),"true",
    "同一条依据重新返回时应保留此前的展开状态");
  await page.setViewportSize(wide);
  await currentSource.waitFor();
  await evidencePane.getByRole("button",{name:"打开对应原件",exact:true}).press("Enter");
  const northPdf = page.getByRole("complementary",{name:"凭证.pdf 资源面板",exact:true});
  await northPdf.getByText("1 / 3",{exact:true}).waitFor();
  await northPdf.getByRole("button",{name:"收起",exact:true}).click();
  await work.getByRole("button",{name:"收起原始依据",exact:true}).click();
  const filter = work.locator(".structured-csv-controls");
  await filter.locator(".disclosure-trigger").press("Enter");
  await filter.getByLabel("筛选列").selectOption("地区");
  const equals = filter.getByLabel("等于",{exact:true});
  await equals.fill("华东");
  const apply = filter.getByRole("button",{name:"应用",exact:true});
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__;
    const original = native.invoke;
    const probe = window.__csvApplyProbe = {count:0, fail:true};
    probe.restore = () => {native.invoke=original;};
    native.invoke = (cmd,args) => {
      if (cmd!=="core_request" || args.request.method!=="structured.action" || args.request.params.action!=="csv_view") return original(cmd,args);
      probe.count += 1;
      if (!probe.fail) return original(cmd,args);
      return new Promise((_,reject) => {probe.reject = () => reject(new Error("验收：筛选请求未送达"));});
    };
  });
  try {
    await equals.press("Enter");
    await page.waitForFunction(()=>window.__csvApplyProbe.count===1);
    await page.keyboard.press("Enter");
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(()=>window.__csvApplyProbe.count),1,"待回执时连按 Enter 不得重复提交筛选");
    assert(await apply.isDisabled(),"发送后立即禁用应用");
    await filter.getByRole("status").filter({hasText:"正在计算…"}).waitFor();
    await page.evaluate(()=>{
      const probe=window.__csvApplyProbe; probe.fail=false; probe.reject();
    });
    await page.getByText("验收：筛选请求未送达",{exact:true}).waitFor();
    assert.equal(await equals.inputValue(),"华东","失败仍保留编辑的筛选参数");
    assert(await apply.isEnabled(),"失败后可重试");
    await apply.press("Enter");
    await work.getByText(/销售.csv.*1 \/ 2 行/).first().waitFor();
    assert.equal(await page.evaluate(()=>window.__csvApplyProbe.count),2);
    assert(await apply.isDisabled(),"成功后同一筛选不会再次提交");
  } finally {
    await page.evaluate(()=>window.__csvApplyProbe.restore());
  }
  await work.getByText(/销售.csv.*1 \/ 2 行/).first().waitFor();
  await work.getByRole("button", {name:"查看原始依据"}).click();
  const proof = work.getByRole("region", {name:"分析依据",exact:true});
  await proof.waitFor();
  const compare = work.locator(".content-compare-grid");
  assert.equal(await compare.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 2);
  await proof.getByRole("button", {name:/凭证.pdf.*第 2 页/}).click();
  await capture("06-csv-wide-comparison");
  await input.fill("待发送的核对草稿");
  await proof.getByRole("button", {name:"打开对应原件",exact:true}).click();
  const pdf = page.getByRole("complementary", {name:"凭证.pdf 资源面板",exact:true});
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  assert.equal(await input.inputValue(), "待发送的核对草稿");
  const pdfView = await pdf.locator(".resource-content").elementHandle();
  await capture("07-csv-pdf-expanded");
  await pdf.getByRole("button", {name:"收起",exact:true}).click();
  await work.getByText(/销售.csv.*1 \/ 2 行/).first().waitFor();
  assert.equal(await input.inputValue(), "待发送的核对草稿");
  await page.setViewportSize(narrow);
  await page.getByRole("group", {name:"查看内容"}).getByRole("button", {name:"分析依据",exact:true}).click();
  await proof.getByRole("button", {name:"打开对应原件",exact:true}).waitFor();
  await capture("08-csv-narrow-tabs");
  await proof.getByRole("button", {name:"打开对应原件",exact:true}).click();
  await pdf.getByText("2 / 3",{exact:true}).waitFor();
  assert(await pdfView.evaluate(el => el.isConnected && !el.closest("[hidden]")), "再展开时应恢复同一个 PDF 实例");
  const mode = page.locator(".layout");
  assert.equal(await mode.getAttribute("data-content-mode"), "expanded");
  await pdf.getByRole("button", {name:"收起",exact:true}).click();
  await page.getByRole("group", {name:"查看内容"}).getByRole("button", {name:"分析结果",exact:true}).click();
  await work.getByText(/销售.csv.*1 \/ 2 行/).first().waitFor();
  console.log("PASS CSV 按地区筛选，宽窗内部双列、窄窗切换；PDF 页码、筛选、草稿和组件实例连续");

  await page.setViewportSize({ width: 960, height: 850 });
  await page.locator('input[type=file][accept*="csv"]').setInputFiles([{
    name:"负荷明细.csv", mimeType:"text/csv",
    buffer:Buffer.from("地区,负荷（兆瓦）,时间,站点,负责人,说明\n华东,0,09:00,乙站,甲,完整明细甲\n华北,,09:00,丁站,乙,完整明细乙\n华南,-2.5,09:00,丙站,丁,完整明细丙"),
  }]);
  await page.getByRole("button", {name:"移除 负荷明细.csv"}).waitFor();
  await ask("打开这份负荷 CSV 的分析");
  await work.getByText(/负荷明细.csv.*3 \/ 3 行/).first().waitFor();
  const csvRecords = work.getByRole("region", {name:"分析结果", exact:true});
  const east = csvRecords.getByRole("button", {name:/展开记录：.*华东，负荷（兆瓦）：0$/});
  const north = csvRecords.getByRole("button", {name:/展开记录：.*华北，负荷（兆瓦）：—$/});
  await east.waitFor();
  await north.waitFor();
  assert.equal(await csvRecords.getByText("完整明细甲", {exact:true}).count(), 0, "不默认铺满全部列");
  await east.press("Enter");
  await csvRecords.getByText("完整明细甲", {exact:true}).waitFor();
  await page.setViewportSize(narrow);
  await east.waitFor();
  assert.equal(await east.getAttribute("aria-expanded"), "true");
  await csvRecords.getByText("完整明细甲", {exact:true}).waitFor();
  assert(await csvRecords.evaluate(el => el.scrollWidth < el.clientWidth + 2), "展开后无需横向滚动");
  await csvRecords.getByRole("button",{name:"核对",exact:true}).click();
  await proof.getByText("CSV 第 2 行", {exact:false}).first().waitFor();
  await page.setViewportSize(wide);
  await ask("按 地区 分组，汇总 负荷（兆瓦）");
  await work.locator(".structured-summary").getByText(/缺失值不计入/).waitFor();
  const exported = work.getByRole("link",{name:"下载分析与建议",exact:true});
  await exported.waitFor();
  const artifact = await exported.evaluate(link => fetch(link.href).then(response => response.json()));
  assert.equal(artifact.columns[1].label, "负荷（兆瓦）");
  assert.equal(artifact.visual.layout.y.label, artifact.columns[1].label);
  assert.deepEqual(artifact.visual.layout.series[0].values, [0, null, -2.5]);
  assert.deepEqual(artifact.rows.map(row => row.values.value), ["0", "—", "-2.5"]);
  console.log("PASS 普通与窄窗关键字段先读、键盘展开核对；图表和导出一致保留兆瓦、零和缺失");

  await page.locator('input[type=file][accept*="csv"]').setInputFiles([{
    name:"不同单位.csv", mimeType:"text/csv",
    buffer:Buffer.from("地区,重量（千克）,扣减（克）\n华东,2,500\n华北,3,100"),
  }]);
  await page.getByRole("button", {name:"移除 不同单位.csv"}).waitFor();
  await ask("打开这份重量 CSV 的分析");
  await work.getByText(/不同单位.csv.*2 \/ 2 行/).first().waitFor();
  await ask("按 地区 分组，汇总 重量（千克）");
  const validTotal = work.locator(".structured-summary").getByText(/重量（千克）合计：5/);
  await validTotal.waitFor();
  for (const operation of ["减去", "对照"]) {
    await ask("按 地区 分组，汇总 重量（千克），" + operation + " 扣减（克）");
    await page.getByText("「重量（千克）」、「扣减（克）」的单位不同。请先统一单位，再扣减或对照。", {exact:true}).waitFor();
    assert(await validTotal.isVisible(), "不同单位的错误操作不能覆盖上一份有效工作台");
    assert.equal(await work.getByText("-498", {exact:true}).count(),0);
  }
  console.log("PASS 不同单位的 CSV 扣减和对照都提示先统一单位，保留正确的原合计");

  await page.locator('input[type=file][accept*="csv"]').setInputFiles([{
    name:"地图样板.csv", mimeType:"text/csv",
    buffer:Buffer.from("名称,纬度,经度\n东点,0,179.9\n西点,0,-179.9\n未录入,,"),
  }]);
  await page.getByRole("button", {name:"移除 地图样板.csv"}).waitFor();
  await ask("打开这份 CSV 工作台");
  const mapRegion = work.getByRole("region", { name: "位置地图" });
  const pin = mapRegion.getByRole("button", { name: "东点，纬度 0，经度 179.9" });
  await pin.waitFor();
  const grid = mapRegion.getByRole("group", {name:"按经纬度查看记录"});
  assert.match(await grid.evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);
  await mapRegion.getByText("已定位 2 条",{exact:true}).waitFor();
  assert.equal(await grid.locator(".csv-location-north").innerText(),"↑ 北");
  assert.equal(await grid.locator(".csv-location-east").innerText(),"东 →");
  assert.equal(await pin.getAttribute("data-pin"),"point");
  await pin.press("Enter");
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await mapRegion.getByRole("status").filter({hasText:"已选：东点"}).waitFor();
  await page.setViewportSize(wide);
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await mapRegion.scrollIntoViewIfNeeded();
  await capture("09-csv-map");
  console.log("PASS 地图材质、窄窗键盘选择、宽窗还原保持原经纬度");

}
async function scrollPerformance(page) {
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const editor = page.getByRole("textbox",{name:"消息"});
  const timeline = page.locator(".thread");
  const ask = async (text) => { await editor.fill(text); await editor.press("Enter"); };
  await ask("帮我看看这周的专注时间");
  await timeline.getByRole("figure", {name:"专注时间",exact:true}).locator(".plot svg").waitFor();
  await ask("检查生成中向上滚动");
  const streaming = timeline.locator('article[data-status="生成中"]')
    .filter({hasText:"正在输出滚动验收回复。"}).first();
  // The fixture holds the end frame, so these measurements include a live answer.
  await streaming.waitFor();
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await streaming.waitFor();
  const cost = await timeline.evaluate(async el => {
    const articles = el.querySelectorAll(":scope > article");
    const target = articles[80];
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const original = Element.prototype.getBoundingClientRect;
    const hit = document.caretRangeFromPoint;
    let layouts = 0, carets = 0;
    Element.prototype.getBoundingClientRect = function () {
      if (this === el || this.closest(".thread") === el) layouts++;
      return original.call(this);
    };
    if (hit) document.caretRangeFromPoint = function (...args) {
      carets++;
      return hit.apply(this, args);
    };
    try {
      el.scrollTop += original.call(target).top - original.call(el).top + 50;
      await nextFrame();
      let max = 0, moved = 0, unexpected = 0;
      for (let i = 0; i < 24; i++) {
        layouts = 0;
        const top = el.scrollTop + 17;
        el.scrollTop = top;
        await nextFrame();
        max = Math.max(max, layouts);
        if (el.scrollTop === top) moved++;
        else unexpected++;
      }
      return { count: articles.length, max, moved, unexpected, carets };
    } finally {
      Element.prototype.getBoundingClientRect = original;
      if (hit) document.caretRangeFromPoint = hit;
    }
  });
  assert(cost.count >= 100 && cost.moved >= 23 && cost.unexpected <= 1, JSON.stringify(cost));
  assert(cost.max > 0 && cost.max <= 25 && cost.carets === 0, "活动滚动要测量有界且不查字行：" + JSON.stringify(cost));
  await streaming.waitFor({state:"detached"});
  assert(await timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight > 1000),
    "输出结束时不能将正在读历史的用户拉回底部");
  const form = page.locator(".composer");
  assert.equal(await page.locator("#chat-pane").getAttribute("data-floating-entry"),"true");
  const frame = () => timeline.evaluate(el => {
    const composer = document.querySelector(".composer").getBoundingClientRect();
    const tray = document.querySelector(".conversation-entry").getBoundingClientRect();
    const viewport = el.getBoundingClientRect();
    return { top:el.scrollTop, bottom:viewport.bottom, tray:tray.top, cover:tray.height,
      gap:el.scrollHeight-el.scrollTop-el.clientHeight, padding:parseFloat(getComputedStyle(el).paddingBottom),
      x:composer.x, y:composer.y };
  });
  const short = await frame();
  assert(short.bottom > short.tray + 40, "内容滚动区延伸至悬浮层背后");
  const draft = Array.from({length:36},(_,i)=>"一段用于检查滚动的长草稿 " + i).join("\n");
  await editor.fill(draft);
  await page.waitForFunction(h => document.querySelector(".conversation-entry").getBoundingClientRect().height > h + 35, short.cover);
  const tall = await frame();
  assert.equal(tall.top,short.top,"长草稿不改变正在读的位置");
  assert(tall.padding >= tall.cover + 12,"安全留白跟随真实高度");
  assert(await editor.evaluate(el=>el.scrollHeight > el.clientHeight),"超长草稿在输入框内滚动");
  await timeline.evaluate(el => {el.scrollTop=el.scrollHeight;});
  await page.waitForFunction(() => {
    const el=document.querySelector(".thread"), dock=document.querySelector(".conversation-entry");
    const last=el.querySelector("article:last-of-type");
    return !!last && last.getBoundingClientRect().bottom < dock.getBoundingClientRect().top;
  });
  const atEnd = await frame();
  assert(atEnd.gap < 1);
  await editor.fill("");
  await page.waitForFunction(h=>document.querySelector(".conversation-entry").getBoundingClientRect().height < h, tall.cover);
  assert((await frame()).gap < 1,"在末尾时输入框缩回也不丢失末尾");

  // Focus a real control after placing it behind the overlay, without native
  // scroll assistance. The dock itself, not merely the scrollport, is the limit.
  const resultButton = timeline.getByRole("button",{name:"图表选项"}).first();
  await resultButton.evaluate(button => {
    const scroller=button.closest(".thread"), tray=document.querySelector(".conversation-entry");
    scroller.scrollTop += button.getBoundingClientRect().top-tray.getBoundingClientRect().top-2;
    button.focus({preventScroll:true});
  });
  await page.waitForFunction(() => {
    const active=document.activeElement, tray=document.querySelector(".conversation-entry");
    return active?.getAttribute("aria-label") === "图表选项"
      && active.getBoundingClientRect().bottom <= tray.getBoundingClientRect().top-6;
  });
  await page.setViewportSize({width:520,height:730});
  await form.waitFor();
  assert((await frame()).bottom > (await frame()).tray + 35);
  const evidence=process.env.YUNYI_FLOAT_EVIDENCE;
  if(evidence) {
    await page.evaluate(() => document.activeElement.blur());
    await page.setViewportSize({width:1440,height:960});
    await timeline.evaluate(async el => {
      const figure = el.querySelector('[aria-label="专注时间"].panel-chart');
      const top = document.querySelector(".composer").getBoundingClientRect().top;
      el.scrollTop += figure.getBoundingClientRect().bottom - top - 22;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await page.screenshot({path:evidence,animations:"disabled"});
  }
  console.log("PASS floating entry: full scrollport, dynamic clearance, stable history, visible end and focus");
  console.log("PASS 100+ 条含图表对话，流式输出期间历史滚动：" + JSON.stringify(cost));
}
module.exports = {readingPolish, scrollPerformance};
