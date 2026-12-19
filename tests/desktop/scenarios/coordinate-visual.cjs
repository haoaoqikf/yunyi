const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function coordinateVisual(page) {
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  const reading = page.getByRole("region", {name:"当前回答", exact:true});
  const assistant = 'article[data-author="assistant"][id^="msg-"]';
  const replies = reading.locator(assistant);
  const send = async (text, expected) => {
    const previous = await replies.count() ? await replies.last().getAttribute("id") : null;
    await editor.fill(text);
    await editor.press("Enter");
    const reply = reading.locator(assistant + (previous ? `:not(#${previous})` : "")).last();
    await reply.getByText(expected, {exact:true}).first().waitFor({timeout:20000});
    return reply;
  };
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await page.evaluate(() => {
    window.__rawVisualText = false;
    new MutationObserver(() => {
      if ([...document.querySelectorAll("article[data-author=assistant] .body")].some(body =>
        /"layout"\s*:\s*\{|"cells"\s*:\s*\[/.test(body.textContent))) window.__rawVisualText = true;
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  const periodic = await send("给我画一下这个元素周期表。", "坐标矩阵已交付。");
  const table = periodic.locator(".coordinate-matrix");
  const cells = await table.locator("tr").evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent)));
  assert.equal(cells.length,9);
  assert(cells.every(row=>row.length===18));
  assert.equal(new Set(cells.flat().filter(Boolean)).size,118);
  assert.equal(cells.flat().filter(Boolean).length,118);
  assert.equal(cells[0][0],"H");
  await periodic.locator(".matrix-meta").getByText("118 个填充项",{exact:true}).waitFor();
  const materials = await table.locator("tr").first().locator("td").evaluateAll(cells =>
    cells.slice(0,2).map(cell=>getComputedStyle(cell).backgroundImage));
  assert.match(materials[0], /linear-gradient/, "实际单元格复用玻璃表面");
  assert.equal(materials[1],"none", "空坐标保持无填充");
  assert.equal(cells[0][17],"He");
  assert(cells[0].slice(1,17).every(text=>text===""));
  assert.deepEqual([cells[7][2],cells[7][16],cells[8][2],cells[8][16]],["La","Lu","Ac","Lr"]);
  if (process.env.YUNYI_COORDINATE_VISUAL_EVIDENCE) {
    const folder = process.env.YUNYI_COORDINATE_VISUAL_EVIDENCE;
    fs.mkdirSync(folder,{recursive:true});
    await periodic.locator(".matrix-frame").first().screenshot({path:path.join(folder,"C22-matrix-wide.png"),animations:"disabled"});
  }
  await page.setViewportSize({width:390,height:760});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await periodic.getByText(/9 行 × 18 列/).waitFor();
  assert.equal(await table.count(),0);
  await periodic.getByRole("button",{name:"展开",exact:true}).press("Enter");
  // The workspace keeps previously visited resources mounted but hidden.
  const preview = page.locator("aside.resource-panel:not([hidden])");
  assert.equal(await preview.locator(".coordinate-matrix td[data-filled]").count(),118);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  await preview.waitFor({state:"detached"});
  await page.setViewportSize({width:1360,height:900});
  await page.emulateMedia({colorScheme:"light"});
  console.log("PASS 118 个元素经核心进入实际矩阵，核对坐标、空位和窄窗预览");
  const room = await send("给我画一下这个会场座位图。", "过道留空。");
  const row = room.locator(".coordinate-matrix tr").first();
  assert.deepEqual((await row.locator("td").allTextContents()).slice(0,5),["A1","A2","","A3",""]);
  async function categoryCodes(scope) {
    const known = scope.getByRole("cell", {name:"A1 · 已订",exact:true});
    const pending = scope.getByRole("cell", {name:"B6 · 待确认",exact:true});
    assert.equal(await known.getAttribute("data-tone"), await pending.getAttribute("data-tone"),
      "验收应包含复用底色的两个分类");
    const key = scope.getByRole("list", {name:"分类",exact:true});
    assert.equal(await key.getByRole("listitem").count(),5);
    for (const [cell, name, ordinal] of [[known,"已订","1"], [pending,"待确认","5"]]) {
      const marker = cell.locator(".matrix-category-code");
      assert.equal(await marker.count(), 1, "同色分类必须有独立可见编号");
      const keyMarker = key.getByText(name,{exact:true}).locator(".matrix-category-code");
      for (const code of [marker, keyMarker]) {
        assert(await code.isVisible());
        assert.equal(await code.evaluate(el=>getComputedStyle(el,"::after").content), JSON.stringify(ordinal));
      }
    }
    assert.equal(await scope.getByRole("cell", {name:"B4",exact:true})
      .locator(".matrix-category-code").count(),0,"没有类别的格子不添加标记");
  }
  await categoryCodes(room);
  await page.setViewportSize({width:390,height:760});
  await room.getByText(/2 行 × 14 列/).waitFor();
  await room.getByRole("button",{name:"展开",exact:true}).press("Enter");
  await categoryCodes(preview);
  const narrowMatrix = preview.locator(".matrix-scroll");
  await narrowMatrix.focus();
  await narrowMatrix.press("ArrowRight");
  await page.waitForFunction(el=>el.scrollLeft>0, await narrowMatrix.elementHandle());
  await page.keyboard.press("Escape");
  await preview.waitFor({state:"detached"});
  await page.setViewportSize({width:1360,height:900});
  console.log("PASS 不同题材复用矩阵，过道不被补格；宽窄视图同色类别编号与图例一致，支持键盘平移");
  const oversized = await send("给我画一下这个施工点的排布。", "按位置标注施工点。");
  const link = oversized.getByRole("button", {name: /位置排布\.html/});
  await link.waitFor();
  assert(!/看这张图时/.test(await oversized.innerText()));
  assert.equal(await preview.count(),0,"网页不自动打开");
  await link.click();
  const iframe = preview.frameLocator("iframe");
  await iframe.getByRole("heading", {name:"施工区跨格结果"}).waitFor();
  await preview.getByRole("button", {name:"收起",exact:true}).click();
  await preview.waitFor({state:"detached"});
  const mixed = await send("给我画一下对照的场地布局，两张图。", "已有座位图可以照看。");
  await mixed.getByRole("button", {name: /跨格施工图\.html/}).waitFor();
  assert.equal(await mixed.locator(".coordinate-matrix").count(),1);
  assert.equal(await mixed.locator(".matrix-category-code:visible").count(),0,
    "底色未复用的简单矩阵不增加编号");
  await page.emulateMedia({forcedColors:"active"});
  assert(await mixed.locator(".coordinate-matrix .matrix-category-code:visible").count() > 0,
    "系统强制配色抹去底色后，分类编号仍可见");
  await page.emulateMedia({forcedColors:"none"});
  assert.match(await mixed.innerText(),/此说明独立成立/);
  assert.doesNotMatch(await mixed.innerText(),/看这张图时/);
  console.log("PASS 超限补图不重跑任务，既有内置图和正文保持；网页真实可打开");
  const noWeb = await send("给我画一下这个跨格排布，不要网页。", "保留可读方案。");
  await noWeb.getByText(/跨格施工图未能生成/).waitFor();
  assert.equal(await noWeb.locator(".resource-chip, a").count(),0);
  const failed = await send("给我画一下另一个跨格排布。", "此图已尝试。");
  await failed.getByText(/跨格施工图未能生成/).waitFor();
  assert.equal(await failed.locator(".resource-chip, a").count(),0);
  await send("解释刚才常见的表达方式。", "坐标矩阵可以保留精确位置。");
  console.log("PASS 禁止网页、网页也失败和纯说明，均无虚假链接");
  const sankey = await send("桑基图是什么？给我画一个示例。", "示例使用假设数据，总量是 10。");
  const figure = sankey.locator('figure[data-chart-kind="sankey"]');
  await figure.waitFor();
  await figure.locator("button[aria-haspopup=menu]").press("ArrowDown");
  await figure.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  const tab = figure.getByRole("table",{name:"图表数据"});
  assert.deepEqual(await tab.locator("tbody tr").evaluateAll(rows=>rows.map(row=>
    [...row.querySelectorAll("td")].map(cell=>cell.innerText))), [["来源","去向甲","7"],["来源","去向乙","3"]]);
  assert.equal(await sankey.getByRole("link").count(),0);
  await send("桑基图是什么？", "桑基图仅解释，不要求示例。");
  console.log("PASS 先问图名再要示例仍走原生桑基图，核对两条实际流量；纯问答保持原样");
  const repaired = await send("给我画一下双区坐标图。", "第一块有效，不要重做。");
  await repaired.getByRole("region",{name:"已修第二块",exact:true}).waitFor();
  assert.deepEqual(await repaired.locator(".coordinate-matrix").evaluateAll(tables => tables.map(
    table=>[...table.querySelectorAll("td[data-filled]")].map(cell=>cell.textContent))),
    [["A1","A2","A3","B4"],["甲","乙"]]);
  assert.match(await repaired.innerText(),/第二块有一个位置错误/);
  assert.equal(await repaired.locator(".resource-chip").count(),0,"重复坐标只修结构，不转网页");
  const tooWide = await send("给我画一下大型场地分区。", "这次需要超过原生上限。");
  await tooWide.getByRole("button",{name:/大幅分区图\.html/}).waitFor();
  assert.equal(await tooWide.locator(".coordinate-matrix").count(),0);
  assert.equal(await page.evaluate(()=>window.__rawVisualText),false);
  console.log("PASS 重复坐标只修第二块；首轮明确超限直接用网页；重试不泄漏协议 JSON");
  const explanation=await send("只解释一下桑基图。","桑基图用流带宽度表示流量。只解释。");
  assert.equal(await explanation.locator("figure").count(),0);
  const followup=await send("拿刚才那个画一下，100 元分 70 元给房租、30 元给吃饭。","这 100 元分给房租和吃饭。");
  const followFigure=followup.locator('figure[data-chart-kind="sankey"]');
  await followFigure.waitFor();
  await followFigure.locator("button[aria-haspopup=menu]").press("ArrowDown");
  await followFigure.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  const followTable=followFigure.getByRole("table",{name:"图表数据"});
  assert.deepEqual(await followTable.locator("tbody tr").evaluateAll(rows=>rows.map(row=>
    [...row.querySelectorAll("td")].map(cell=>cell.innerText))), [["收入","房租","70"],["收入","吃饭","30"]]);
  assert.equal(await followup.locator("figure").count(),1);
  console.log("PASS 跨轮不重复图名，模型从历史选择工具；实际桑基图数据 70 与 30");
  const fallback=await send("下一张就这样做，北区横跨两个位置。","我已整理出分区。");
  await fallback.getByRole("button",{name:/全部分区\.html/}).waitFor();
  const forbidden=await send("这个也照刚才做，但不要网页。","这次保留文字说明。");
  await forbidden.getByText(/未能生成：该图/).waitFor();
  assert.equal(await forbidden.locator(".resource-chip").count(),0);
  const textOnly=await send("这次只用文字描述，不要画图。","只保留位置说明。");
  assert.equal(await textOnly.locator(".coordinate-matrix, .resource-chip").count(),0);
  console.log("PASS 跨轮不能内置时工具单独补网页；明确拒绝时不创建网页；只要文字时拒绝误调用");

  const catalog = await send("你都支持哪些图表类型？", "下面是图表类型。部分使用场景可以拖动滑杆查看不同参数。");
  await catalog.getByRole("table").nth(1).waitFor();
  assert.equal(await catalog.getByRole("table").count(), 2);
  assert.doesNotMatch(await catalog.innerText(), /未完整生成|未能生成/);
  assert.match(await catalog.innerText(), /可以拖动滑杆查看不同参数/);
  const partial = await send("请画一张订单折线图，再加一个滑杆来调整订单数量。", "周二订单增加。");
  const line = partial.locator('figure[data-chart-kind="line"]');
  await line.waitFor();
  const warning = partial.getByText("交互面板未完整生成。", {exact:true});
  await warning.waitFor();
  assert.equal(await partial.getByRole("slider").count(), 0);
  assert.equal(await line.evaluate((node) => {
    const warning = [...node.closest("article").querySelectorAll("p")]
      .find((p) => p.textContent.trim() === "交互面板未完整生成。");
    return Boolean(warning && (node.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING));
  }),true,"提醒在已交付的图之后");
  assert.match(await partial.innerText(), /来源：示例订单/);
  console.log("PASS 介绍性问答保留两张表且不误报；明确滑杆请求仍校验，部分失败就地标记");
  const publication = await send('"C:\\D_Merged_From_D\\project\\first-party\\yunyi" 我画一下这个项目的架构图。', "项目由桌面与核心组成。");
  await publication.getByText("所需的图形或控件未完整生成。", {exact:true}).waitFor();
  assert.equal(await publication.locator("figure, .resource-chip").count(), 0);
  const redrawn = await send("重新画一下", "原项目的结构已整理。");
  const overview = redrawn.locator('[data-diagram-kind=architecture]');
  await overview.locator("[data-diagram-node]").first().waitFor();
  assert.deepEqual(await overview.locator("[data-diagram-node] > title").allTextContents(),["桌面","核心"]);
  assert.equal(await overview.locator("[data-diagram-edge]").count(),1);
  assert.doesNotMatch(await redrawn.innerText(),/未完整生成|repair_native_diagram/);

  const expanded = await send("画一下这个园区的架构图，保留全部 25 个系统。","展开全部系统。");
  const detailLink = expanded.getByRole("button",{name:/项目架构\.html/});
  await detailLink.click();
  const fullPage = preview.frameLocator("iframe");
  await fullPage.getByRole("heading",{name:"园区完整架构"}).waitFor();
  assert.equal(await fullPage.getByRole("listitem").count(),25);
  await preview.getByRole("button", {name:"收起",exact:true}).click();
  await preview.waitFor({state:"detached"});

  const noPage = await send("画一下这个园区的架构图，保留全部细节，不要网页。","禁止网页时按层分开。");
  const toggles = noPage.getByRole("button", {name:"在对话中展开图",exact:true});
  assert.equal(await toggles.count(),2);
  const names = [];
  for (const [index, expected] of [13,12].entries()) {
    await toggles.first().focus();
    await toggles.first().press("Enter");
    const graph = noPage.locator('[data-diagram-kind=architecture]').nth(index);
    await graph.locator(`[data-diagram-node="n${index === 0 ? 12 : 24}"]`).waitFor();
    assert(await graph.evaluate(el => el.closest(".panel-body").contains(document.activeElement)),
      "用键盘展开密集架构图后，焦点应留在刚打开的图区域");
    await page.keyboard.press("Tab");
    assert(await graph.evaluate(el => el.contains(document.activeElement)),
      "展开后下一次 Tab 应进入新图自己的操作");
    assert.equal(await graph.locator('[data-diagram-node]').count(),expected);
    names.push(...await graph.locator('[data-diagram-node] > title').allTextContents());
  }
  assert.equal(new Set(names).size,25);
  assert.equal(await noPage.locator(".resource-chip").count(),0);
  const automatic = await send("画一张系统架构图，全部 25 个节点都要。","这次按完整节点交付。");
  await automatic.getByRole("button",{name:/项目架构\.html/}).waitFor();
  assert.equal(await automatic.locator("[data-diagram-kind]").count(),0);
  console.log("PASS 架构图无效字段仅补图，跨轮重画保留图种，超限自动转应用内网页，不要网页时分图");

}

module.exports={coordinateVisual};
