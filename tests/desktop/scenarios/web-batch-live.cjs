const assert = require("node:assert/strict");

const other = [
  ["HTTP Semantics RFC 9110", "https://www.rfc-editor.org/info/rfc9110", "rfc-editor.org"],
  ["W3C Web Content Accessibility Guidelines WCAG 2.2", "https://www.w3.org/TR/WCAG22/", "w3.org"],
];
const series = ["世界银行中国 2022 年现价美元 GDP（逐字给出未四舍五入的官方观测原数）",
  "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json", "worldbank.org"];
const pythonStyle = ["Python PEP 8 Style Guide", "https://peps.python.org/pep-0008/", "python.org"];

async function webBatchLive(page, mode, timeout) {
  if (mode === "pipeline-fixture") {
    const editor = page.getByRole("textbox",{name:"消息",exact:true});
    await editor.fill("这是隔离的网页检索验收，三项都要核对。调用一次 search_web_batch，read_top=true，三条查询分别包含 BlueOak、SilverBirch、WhitePine。仅用实际读到的正文给出每项 Q2 订单数和可点击来源，不猜数。");
    const start = Date.now();
    await editor.press("Enter");
    const answer = page.locator('article[data-author="assistant"][data-status="完成"]').last();
    await answer.waitFor({timeout});
    const body = await answer.innerText();
    for (const value of [137,283,421]) assert(body.includes(String(value)), "须用隔离网页实际证据中的订单数");
    const links = await answer.locator("a").evaluateAll(nodes => nodes.map(n => n.getAttribute("href")));
    for (const url of ["https://example.org/blueoak","https://example.com/silverbirch","https://example.net/whitepine"])
      assert(links.includes(url), "须引用取证结果");
    console.log("WEB_BATCH_CONTROLLED_LIVE_MODEL", JSON.stringify({wall_ms:Date.now()-start,verified:3}));
    return;
  }
  const subjects = [mode === "sources" ? series : pythonStyle, ...other];
  const editor = page.getByRole("textbox", {name:"消息"});
  const article = page.getByRole("region", {name:"当前回答", exact:true})
    .locator('article[data-author="assistant"][id^="msg-"]');
  const rows = subjects.map(([name, url]) => mode === "sources" ? `${name}：${url}` : name).join("\n");
  await editor.fill((mode === "sources" ? "同时读取这三个明确网址，不先搜索。" : "用三条独立查询同时在网上查这三个东西，尽量选官方来源。")
    + "只给实际读到正文的来源放可点击链接；读不到的另写未核实，不给链接，不靠已有知识或搜索摘要代替取证。\n" + rows);
  if (mode === "sources") await page.evaluate(() => {
    const label = document.querySelector(".command-status-label");
    const stages = (window.__webBatchStages = []);
    const phase = () => {
      const text = label?.textContent.trim();
      if (text && stages.at(-1) !== text) stages.push(text);
    };
    new MutationObserver(phase).observe(label, {childList: true, subtree: true, characterData: true});
  });
  const start = Date.now();
  await editor.press("Enter");
  await article.waitFor({timeout});
  const body = await article.innerText();
  const links = await article.locator("a").evaluateAll(nodes => nodes.map(n => n.getAttribute("href")));
  const cited = subjects.filter(([, , domain]) => links.some(url => {
    try {
      const host = new URL(url).hostname;
      return host === domain || host.endsWith("." + domain);
    } catch { return false; }
  })).length;
  console.log("WEB_BATCH_LIVE_RESULT", JSON.stringify({mode, wall_ms:Date.now()-start, cited}));
  if (mode === "sources") {
    const stages = await page.evaluate(() => window.__webBatchStages);
    const reading = stages.indexOf("正在查网页");
    assert(reading >= 0 && stages.indexOf("正在整理答案") > reading, "网页进度先取证后整理：" + stages.join(" → "));
    console.log("WEB_BATCH_LIVE_STAGES", JSON.stringify(stages));
    assert.match(body.replace(/[,，\s]/g, ""), /18316765021690/, "显示实际读取的世界银行原数");
    assert(links.includes(series[1]), "提供实际使用的世界银行来源");
    const status = article.getByRole("button", {name:/^核实 \d+ 个来源，另 \d+ 个网页未读到$/});
    if (await status.count()) {
      const [verified, unavailable] = (await status.innerText()).match(/\d+/g).map(Number);
      assert(verified >= 1 && unavailable >= 1, "状态应保留实际核实的来源，并列出未读到的网页");
      assert.equal(verified + unavailable, subjects.length, "三项明确网址各计一次");
      assert(cited <= verified, "引用不得超过实际读取成功的来源");
      if (unavailable === 2) {
        assert.equal(verified, 1);
        assert.equal(cited, 1, "两站不可达时，只引用成功读取的世界银行原始数据");
      }
      await status.click();
      const reasons = article.getByRole("list", {name:"未读到的原因"});
      await reasons.waitFor({timeout:5000});
      const detail = await reasons.innerText();
      assert(!/https?:\/\//.test(detail), "读取状态只展示分类与数量，不暴露原始网址");
      const count = (detail.match(/\d+/g) ?? []).map(Number).reduce((sum, value) => sum + value, 0);
      assert.equal(count, unavailable, "原因明细合计与未读到网页数一致");
      await status.click();
      await reasons.waitFor({state:"hidden", timeout:5000});
      console.log("WEB_BATCH_LIVE_EVIDENCE", JSON.stringify({verified, unavailable}));
    } else {
      assert.equal(cited, 3, "只有三个网站均成功读取时才应省略状态");
    }
    await page.setViewportSize({width:820, height:850});
    assert((await article.innerText()).replace(/[,，\s]/g, "").includes("18316765021690"));
  } else {
    assert.equal(cited, 3, "三个来源应分别有可核对的官网引用；正文须由工具诊断独立确认");
  }
}

module.exports = {webBatchLive};
