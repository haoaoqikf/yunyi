const assert = require("node:assert/strict");

exports.automaticVisualLive = async function(page, timeout) {
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  const reading = page.getByRole("region", {name:"当前回答", exact:true});
  await page.setViewportSize({width:1400,height:900});
  if (process.env.YUNYI_LIVE_ONLY === "semantic-compare") {
    await editor.fill("只用下列虚构数据，不联网。我要读两家公司的营收对照，甲公司和乙公司分别绘制一张柱状图，请勿合为一张。两家同口径、同单位亿元、同时间轴2023、2024、2025；甲公司营收10、20、30；乙公司营收60、80、100。请把同指标两图放在同一章节并在宽屏并排直接对照，注明相同口径。");
    const start = Date.now();
    await editor.press("Enter");
    const report = reading.locator('article[data-author="assistant"][data-status="完成"]').last();
    await report.waitFor({timeout});
    const group = report.locator('[data-shared-scale="true"]');
    await group.getByText("统一纵轴刻度",{exact:true}).waitFor({timeout:6000}).catch(async error => {
      const detail = await page.evaluate(async () => {
        const reply = await window.__TAURI_INTERNALS__.invoke("core_request",{request:{
          version:1,kind:"request",id:"semantic-diagnostic",method:"timeline",params:{},
        }});
        const answer = reply.result?.messages?.findLast(item=>item.role==="云仪" && item.status==="完成");
        return answer && {markers:answer.body?.split("\n").filter(l=>l.includes("yunyi-figures")),
          panels:answer.detail?.components?.map(({title,period_binding,layout})=>({
            title,period_binding,kind:layout.kind,x:layout.x,y:layout.y,categories:layout.categories,
            units:layout.series?.map(series=>series.unit ?? null),
          }))};
      });
      console.error("SEMANTIC_COMPARE_DIAG",JSON.stringify(detail));
      throw error;
    });
    assert.equal(await group.getByRole("figure").count(),2);
    const shown = [];
    for (const plot of await group.getByRole("figure").all()) {
      await plot.getByRole("button",{name:"图表选项"}).click();
      await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
      shown.push((await plot.getByRole("table").getByRole("cell").allTextContents()).map(t=>Number.parseFloat(t)));
    }
    assert(shown.some(values=>[10,20,30].every(v=>values.includes(v))));
    assert(shown.some(values=>[60,80,100].every(v=>values.includes(v))));
    console.log("PASS real DeepSeek semantic comparison with shared scale and source values",Date.now()-start);
    return;
  }
  if (process.env.YUNYI_LIVE_ONLY === "compact") {
    assert(["8192","32768"].includes(process.env.YUNYI_LIVE_CONTEXT_WINDOW), "需要明确的隔离测试窗口");
    const replies = reading.locator('article[data-author="assistant"]');
    async function ask(text) {
      const previous = await replies.count() ? await replies.last().getAttribute("id") : "";
      const start = Date.now();
      await editor.fill(text);
      await editor.press("Enter");
      const answer = reading.locator(`article[data-author="assistant"][data-status="完成"]:not([id="${previous}"])`).last();
      await answer.waitFor({timeout: Math.min(timeout, 120000)});
      return {answer, elapsed:Date.now()-start};
    }
    const plain = await ask("只回复「蓝松验收完成」这六个字，不联网。");
    assert.match(await plain.answer.innerText(), /蓝松验收完成/, "确认供应商返回，而不是本地容量错误");
    assert.equal(await plain.answer.locator(".panel-chart,.visual-reply").count(),0);

    // Data analysis request deliberately doesn't name any display component.
    const trend = await ask("只用这组虚构观测，不联网。帮我使五周的订单起伏一眼可辨，保持原值并说明哪周最低。第 1 到第 5 周的订单依次 23、18、37、12、41 单。");
    const chart = trend.answer.locator(".panel-chart").first();
    // The committed answer can precede the lazily loaded chart renderer.
    await chart.waitFor({timeout:5000}).catch(() => {});
    const charts = await trend.answer.locator(".panel-chart").count();
    if (charts) {
      await chart.getByRole("button",{name:"图表选项"}).click();
      await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
      const numbers = (await chart.getByRole("table").getByRole("cell").allTextContents())
        .map(value => Number.parseFloat(value));
      assert([23,18,37,12,41].every(value=>numbers.includes(value)), "实际图表保留全部原始观测值");
    } else {
      const body = await trend.answer.innerText();
      assert.match(body, /12\s*(?:单|个)/, "没有绘图时仍需给出可核对的实际答案");
      assert.doesNotMatch(body, /上下文容量不足/);
    }
    const partial = /未生成剩余内容/.test(await trend.answer.innerText());
    console.log("COMPACT_LIVE",JSON.stringify({window:process.env.YUNYI_LIVE_CONTEXT_WINDOW,
      plain:plain.elapsed,trend:trend.elapsed,charts,partial}));
    return;
  }
  if (process.env.YUNYI_LIVE_STYLED === "1") {
    const cardLayout = process.env.YUNYI_LIVE_CARD_LAYOUT === "1";
    const overviewLayout = process.env.YUNYI_LIVE_SEMANTIC === "1";
    await editor.fill("只用下面虚构材料，不联网。按所给年度交付营收、净利润、经营现金流三张柱状图，标题分别写营收、净利润、经营现金流，分别用蓝、青绿、紫色。先一句总判断。2023/2024/2025 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。"
      + (cardLayout ? "把营收作为跨两列的主卡，卡片左侧写短结论和说明（不用和开头重复），右侧放营收图；净利润和经营现金流合在下面一张对照卡内，保留两张独立图，附简短的卡内说明。" : "")
      + (overviewLayout ? "请只用一个章节展示这三张图：营收是主图，放在第一行并占全宽；净利润和经营现金流是在第二行并排的两个辅图。三个模块属于同一图组，完整分析写在这组图之后。" : "按经营增长与现金流两节把图排在关联文字附近。"));
    const start = Date.now();
    await editor.press("Enter");
    const current = reading.locator('article[data-author="assistant"]').last();
    let firstBody, firstChart;
    await Promise.all([
      current.locator(".body").first().waitFor({timeout}).then(()=>{firstBody=Date.now()-start;}),
      current.locator(".panel-chart").first().waitFor({timeout}).then(()=>{firstChart=Date.now()-start;}),
    ]);
    const answer=reading.locator('article[data-author="assistant"][data-status="完成"]').last();
    await answer.waitFor({timeout});
    console.log("COMPOSE_TIMING",JSON.stringify({firstBody,firstChart,complete:Date.now()-start}));
    assert.equal(await answer.locator("[data-answer-composition]").count(),1,"图文报告使用统一结果入口");
    const charts = answer.locator(".panel-chart");
    await charts.nth(2).waitFor();
    const entries = [
      [/^营收|营业收入/, [100,124,150]],
      [/^净利润/, [12,16,21]],
      [/现金流/, [15,19,26]],
    ];
    const found = [];
    for (const chart of await charts.all()) {
      const label = await chart.getAttribute("aria-label") ?? "";
      if (!entries.some(([match]) => match.test(label))) continue;
      await chart.getByRole("button",{name:"图表选项"}).click();
      await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
      const numbers = (await chart.getByRole("table").getByRole("cell").allTextContents())
        .map(value=>Number.parseFloat(value.replace(/[，,]/g,"")));
      found.push({chart,label,numbers,tint:await chart.getAttribute("data-chart-accent")});
    }
    const wanted = entries.map(([match, numbers]) => found.find(x => match.test(x.label) && numbers.every(n=>x.numbers.includes(n))));
    assert(wanted.every(Boolean),"原始数据未完整显示：" + JSON.stringify(found.map(({label,numbers})=>({label,numbers}))));
    assert.equal(new Set(wanted.map(x=>x.tint)).size,3,"三张图的实际主色不同");
    if (overviewLayout) {
      const group = answer.locator('[data-figure-layout="overview"]');
      const outline = await answer.locator(".reply-section-figures").evaluateAll(nodes=>nodes.map(n=>({
        layout:n.dataset.figureLayout, titles:[...n.querySelectorAll("[data-chart-slot]")].map(x=>x.dataset.chartSlot),
      })));
      console.log("SEMANTIC_LAYOUT",JSON.stringify(outline));
      await group.locator('[data-primary-figure]').waitFor({timeout:3000});
      assert.match(await group.locator('[data-primary-figure]').getAttribute("data-chart-slot"), /^营收|营业收入/);
      assert.equal(await group.locator('[data-chart-slot]').count(),3);
      console.log("PASS real DeepSeek semantic overview: verified primary and two peers");
    }
    if (cardLayout) {
      const feature = answer.locator(".reply-section-figures[data-feature]");
      const peer = answer.locator(".reply-section-figures[data-paired]");
      const outline = await answer.locator(".reply-section-figures").evaluateAll(nodes=>nodes.map(n=>({
        layout:n.dataset.figureLayout, titles:[...n.querySelectorAll("[data-chart-slot]")].map(x=>x.dataset.chartSlot),
        feature:n.hasAttribute("data-feature"), narration:Boolean(n.querySelector(".reply-card-narration")),
      })));
      console.log("COMPOSE_LAYOUT",JSON.stringify(outline));
      await feature.locator(".reply-card-narration").waitFor({timeout:2000});
      await peer.waitFor({timeout:2000});
      const [leadBox, peerBox] = await Promise.all([feature.boundingBox(),peer.boundingBox()]);
      assert(Math.abs(leadBox.x-peerBox.x) <= 1 && Math.abs(leadBox.width-peerBox.width) <= 1, "同一报告的上下卡共用边线");
    } else if (process.env.YUNYI_VALIDATE_SECTION_LAYOUT === "1") {
      const prose = await answer.locator(".body").first().boundingBox();
      const single = await wanted[2].chart.evaluate(el => (el.closest(".reply-section-figures") ?? el.closest("section.panel") ?? el).getBoundingClientRect().width);
      assert(single <= prose.width+3, "单独的现金流柱图不撑宽：" + JSON.stringify({single,prose:prose.width}));
    }
    const node = await wanted[1].chart.elementHandle();
    await editor.fill("只把净利润换成#B3445A");
    await editor.press("Enter");
    await page.getByText(/^已更新配色：/).waitFor({timeout:5000});
    await page.waitForFunction(({node,tint})=>node.getAttribute("data-chart-accent")!==tint,{node,tint:wanted[1].tint});
    assert.equal(await wanted[0].chart.getAttribute("data-chart-accent"),wanted[0].tint);
    assert.equal(await wanted[2].chart.getAttribute("data-chart-accent"),wanted[2].tint);
    assert(await wanted[1].chart.getByRole("table").isVisible(),"原位置和展开数据保留");
    if (process.env.YUNYI_LIVE_RESULT_MENU === "1") {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      const chart = wanted[0].chart;
      const menu = chart.getByRole("button",{name:"图表选项",exact:true});
      assert.equal(await chart.getByRole("button",{name:"展开图表",exact:true}).count(),0);
      await menu.press("Enter");
      await page.getByRole("menuitem",{name:"复制数据",exact:true}).press("Enter");
      await chart.getByText("已复制数据",{exact:true}).waitFor();
      assert.match(await page.evaluate(()=>navigator.clipboard.readText()), /2025[^\t]*\t150/);
      await menu.press("Enter");
      await page.getByRole("menuitem",{name:"展开图表",exact:true}).press("Enter");
      const preview = page.locator("aside.resource-panel");
      await preview.getByRole("figure",{name:wanted[0].label,exact:true}).waitFor();
      await preview.getByRole("button",{name:"收起",exact:true}).press("Enter");
      await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="图表选项");
      await answer.getByRole("button",{name:"回答操作",exact:true}).press("Enter");
      await page.getByRole("menuitem",{name:"复制全文",exact:true}).press("Enter");
      await answer.getByRole("status").filter({hasText:"已复制"}).waitFor();
      const text = await page.evaluate(()=>navigator.clipboard.readText());
      assert(text.length>10 && !text.includes("复制全文"));
      console.log("PASS real DeepSeek result menus: chart data, expand/return focus and full answer copy");
    }
    const path=process.env.YUNYI_LIVE_REPORT_EVIDENCE;
    if (path) {
      await answer.locator(".body").first().evaluate(el=>el.scrollIntoView({block:"start"}));
      await page.screenshot({path});
    }
    console.log("PASS real DeepSeek chart appearance: 3 different mapped colors, same stored reply, unchanged values");
    return;
  }
  const cases = [
    ["plain", "季度环比是什么意思？只答一句话，不联网。", 0],
    ["single", "周一12单、周二18单、周三24单，画柱状图，不联网。", 1],
    ["dual", "用柱状图展示订单：周一12单、周二18单；用折线图展示退款：周一0单、周二2单。", 2],
    ["finance", "只用以下虚构材料，帮我分析这家公司的经营质量，先给总判断，再分别讲经营增长和现金流质量。用图对照原始营收、净利润、经营现金流的各期数值，图放在解释它的章节里，保留金额单位。2023/2024/2025 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。不要联网。", 3],
    ["science", "总结这个虚构温室试验三个不同观测维度各自的变化，方便快速对照，保留每期观测原值和单位。A、B、C 三周：产量 20、25、29 公斤；耗水 110、94、89 升；坏果率 12、8、4%。只使用提供的数据。", 3],
  ];
  const baseline = process.env.YUNYI_AUTO_BASELINE === "1";
  const cardProbe = process.env.YUNYI_LIVE_TEXT_CARDS;
  for (const [id,text,want] of cardProbe === "only" ? [] : cases.filter(([id]) => !process.env.YUNYI_LIVE_ONLY || process.env.YUNYI_LIVE_ONLY === id)) {
    const article = reading.locator('article[data-author="assistant"]');
    const first = await article.last().getAttribute("id",{timeout:1000}).catch(()=>null);
    await editor.fill(text);
    const click = Date.now();
    await editor.press("Enter");
    const target = first ? reading.locator(`article[data-author="assistant"]:not([id="${first}"])`).last() : article.last();
    let firstChart;
    let firstText;
    const stopAt = Date.now() + timeout;
    while (Date.now() < stopAt) {
      const frames = await target.evaluateAll(els => els.map(el=>({
        status:el.dataset.status, plots:el.querySelectorAll(".panel-chart").length,
        body:!!el.querySelector(".markdown")?.textContent?.trim(),
      })));
      const f = frames.at(-1);
      if (f?.plots && firstChart == null) firstChart = Date.now()-click;
      if (f?.body && firstText == null) firstText = Date.now()-click;
      if (f?.status === "完成") break;
      await new Promise(resolve=>setTimeout(resolve,60));
    }
    await target.locator(".markdown").first().waitFor({timeout:1000});
    assert.equal(await target.getAttribute("data-status"),"完成");
    if (want > 0 && (!baseline || want < 3)) {
      await target.locator(".panel-chart").first().waitFor({timeout:5500}).catch(()=>{});
      if (await target.locator(".panel-chart").count() > 0) {
        firstChart ??= Date.now()-click;
      }
    }
    const charts = await target.locator(".panel-chart").count();
    const grid = target.getByLabel("图表工作区",{exact:true});
    const organized = target.locator(".reply-section-figures");
    const sections = await organized.count();
    const organizedResult = target.locator("[data-answer-composition]");
    assert.equal(await organizedResult.count(),1,"纯文字与图表都使用同一个结果编排入口");
    const layout = Number(await grid.count() > 0 || await organizedResult.locator(".reply-section-figures").count() > 0);
    console.log("AUTO_BENCH", JSON.stringify({id,firstText,firstChart,complete:Date.now()-click,charts,layout}));
    if (!baseline) {
      if (want >= 3) assert(charts >= 3 && charts <= 6, id + " should render distinct charts");
      else assert.equal(charts,want,id);
      assert.equal(layout,want > 0 ? 1 : 0,id);
      if (want>=3) {
        if (id === "finance") {
          const topology = await target.evaluate(el => {
            let section = null;
            const mapped = new Set();
            for (const node of el.querySelectorAll(".body :is(h2,h3,h4), .panel-chart")) {
              if (node.matches(".panel-chart")) { if (section) mapped.add(section); }
              else section = node.textContent;
            }
            return [...mapped];
          });
          assert(topology.length >= 2, "财报需分成至少两个有图的相关章节：" + JSON.stringify(topology));
          assert(await target.locator(".body").first().evaluate(prose =>
            !!(prose.compareDocumentPosition(prose.parentElement.querySelector(".panel-chart")) & Node.DOCUMENT_POSITION_FOLLOWING)));
          assert(!/yunyi-(figures|report)/.test(await target.innerText()));
        }
        const facts = id === "finance"
          ? [[/营收|营业收入/,[100,124,150]],[/净利润|净利/,[12,16,21]],[/现金流/,[15,19,26]]]
          : [[/产量/,[20,25,29]],[/耗水|用水/,[110,94,89]],[/坏果|瑕疵/,[12,8,4]]];
        // Open each chart's data once. A lead chart can contain several
        // comparable series; re-opening it per expected series toggles it off.
        const checked = [];
        for (const figure of await target.locator(".panel-chart").all()) {
          const title = await figure.evaluate(el => el.closest("[data-chart-slot]")?.getAttribute("data-chart-slot")
            ?? el.closest("section.panel")?.getAttribute("aria-label"));
          if (!facts.some(([label]) => label.test(title ?? ""))) continue;
          await figure.getByRole("button",{name:"图表选项"}).click();
          await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
          const cells = await figure.getByRole("table").getByRole("cell").allTextContents();
          const numbers = cells.map(value=>Number.parseFloat(value.replace(/[，,]/g,"")));
          checked.push({title,numbers});
        }
        for (const [label, samples] of facts) {
          assert(checked.some(({title,numbers}) => label.test(title ?? "") && samples.every(value=>numbers.includes(value))),
            id + " did not preserve values for " + label + " " + JSON.stringify(checked));
        }
        const gallery = sections ? organized.first() : await grid.count() ? grid : target;
        const explicitGallery = target.locator("[data-figure-gallery]");
        assert.equal(await explicitGallery.count(),0,"一般多图分析不自动切换成全宽图库");
        const shot = process.env.YUNYI_LIVE_REPORT_EVIDENCE;
        if (id === "finance" && shot) {
          await target.locator(".body").first().evaluate(el => el.scrollIntoView({block:"start"}));
          await page.screenshot({path:shot});
        }
        await page.setViewportSize({width:700,height:900});
        await gallery.evaluate(async el => {
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        });
        const overflow = await gallery.evaluate(el => {
          const right = el.getBoundingClientRect().right;
          return { width:el.clientWidth, scroll:el.scrollWidth,
            children:[...el.querySelectorAll("*")].filter(node=>node.getBoundingClientRect().right>right+2
              && !node.closest(".table-scroll")).slice(0,8).map(node=>node.getAttribute("class") || node.tagName) };
        });
        assert(overflow.scroll <= overflow.width + 1, id + " narrow " + JSON.stringify(overflow));
        await page.setViewportSize({width:1400,height:900});
      }
    }
  }
  if (cardProbe === "1" || cardProbe === "only") {
    const roles = process.env.YUNYI_LIVE_TEXT_ROLES === "1";
    const text = "对比两种文件备份方案：① 本地硬盘，恢复快；② 异地备份，电脑损坏后仍能恢复。做成两张分别有标题的、并排的纯文字卡片；不画图、不联网、不要网页。"
      + (roles ? "把每张卡的一句重点用明显的小标题展示；本地备份标警告：设备和硬盘可能同时损坏。异地卡下面加小字注释：备份与原设备分开。不要自行添加具体数字。" : "");
    const previous = await reading.locator('article[data-author="assistant"]').last().getAttribute("id",{timeout:1000}).catch(()=>null);
    await editor.fill(text);
    await editor.press("Enter");
    const done = reading.locator('article[data-author="assistant"][data-status="完成"]'
      + (previous ? ':not(#'+previous+')' : '')).last();
    await done.waitFor({timeout:65000});
    const cards = done.locator(".panel-group");
    assert.equal(await cards.count(),2, "text card fixture rendered as " + (await reading.innerText()).slice(0,500));
    assert.match(await cards.first().innerText(), /本地.*恢复/s);
    assert.match(await cards.last().innerText(), /异地.*恢复/s);
    assert.equal(await reading.locator(".panel-chart").count(),0);
    if (roles) {
      assert(await cards.locator('[data-text-role="headline"]').count() >= 1, "模型使用有界的小标题角色");
      await cards.first().locator('[data-tone="warning"] svg').waitFor({timeout:2000});
      await cards.last().locator('[data-text-role="caption"]').waitFor({timeout:2000});
    }
    console.log("PASS live text-only comparison cards");
  }
  console.log("PASS automatic-visual-live");
};
