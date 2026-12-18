const assert = require("node:assert/strict");

exports.automaticVisualLive = async function(page, timeout) {
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  const reading = page.getByRole("region", {name:"当前回答", exact:true});
  await page.setViewportSize({width:1400,height:900});
  const cases = [
    ["plain", "季度环比是什么意思？只答一句话，不联网。", 0],
    ["single", "周一12单、周二18单、周三24单，画柱状图，不联网。", 1],
    ["dual", "用柱状图展示订单：周一12单、周二18单；用折线图展示退款：周一0单、周二2单。", 2],
    ["finance", "只用以下虚构材料，帮我分析这家公司的经营质量，对照原始营收、净利润、经营现金流的各期数值，保留金额单位。2023/2024/2025 年，营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。不要联网。", 3],
    ["science", "总结这个虚构温室试验三个不同观测维度各自的变化，方便快速对照，保留每期观测原值和单位。A、B、C 三周：产量 20、25、29 公斤；耗水 110、94、89 升；坏果率 12、8、4%。只使用提供的数据。", 3],
  ];
  const baseline = process.env.YUNYI_AUTO_BASELINE === "1";
  const cardProbe = process.env.YUNYI_LIVE_TEXT_CARDS;
  for (const [id,text,want] of cardProbe === "only" ? [] : cases) {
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
    const layout = await grid.count();
    console.log("AUTO_BENCH", JSON.stringify({id,firstText,firstChart,complete:Date.now()-click,charts,layout}));
    if (!baseline) {
      if (want >= 3) assert(charts >= 3 && charts <= 4, id + " should render distinct charts");
      else assert.equal(charts,want,id);
      assert.equal(layout,want>=3?1:0,id);
      if (want>=3) {
        const facts = id === "finance"
          ? [[/营收|营业收入/,[100,124,150]],[/净利润|净利/,[12,16,21]],[/现金流/,[15,19,26]]]
          : [[/产量/,[20,25,29]],[/耗水|用水/,[110,94,89]],[/坏果|瑕疵/,[12,8,4]]];
        // Open each chart's data once. A lead chart can contain several
        // comparable series; re-opening it per expected series toggles it off.
        const checked = [];
        for (const slot of await grid.locator(".reply-chart-slot").all()) {
          const title = await slot.getAttribute("data-chart-slot");
          if (!facts.some(([label]) => label.test(title ?? ""))) continue;
          const figure = slot.locator(".panel-chart");
          if (!(await figure.count())) continue;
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
        const main = await grid.locator(".reply-chart-slot").first().boundingBox();
        const second = await grid.locator(".reply-chart-slot").nth(1).boundingBox();
        assert(main && second && main.width > second.width * 1.5, "首图独占一行");
        await page.setViewportSize({width:700,height:900});
        await grid.evaluate(async el => {
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        });
        const overflow = await grid.evaluate(el => {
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
    const text = "对比两种文件备份方案：① 本地硬盘，恢复快；② 异地备份，电脑损坏后仍能恢复。做成两张分别有标题的、并排的纯文字卡片；不画图、不联网、不要网页。";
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
    console.log("PASS live text-only comparison cards");
  }
  console.log("PASS automatic-visual-live");
};
