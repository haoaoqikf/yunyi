const assert = require("node:assert/strict");

const other = [
  ["HTTP Semantics RFC 9110", "https://www.rfc-editor.org/info/rfc9110", "rfc-editor.org"],
  ["W3C Web Content Accessibility Guidelines WCAG 2.2", "https://www.w3.org/TR/WCAG22/", "w3.org"],
];
const series = ["世界银行中国 2022 年现价美元 GDP（逐字给出未四舍五入的官方观测原数）",
  "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json", "worldbank.org"];
const pythonStyle = ["Python PEP 8 Style Guide", "https://peps.python.org/pep-0008/", "python.org"];

async function webBatchLive(page, mode, timeout) {
  const subjects = [mode === "sources" ? series : pythonStyle, ...other];
  const editor = page.getByRole("textbox", {name:"消息"});
  const article = page.getByRole("region", {name:"当前回答", exact:true})
    .locator('article[data-author="assistant"][id^="msg-"]');
  const rows = subjects.map(([name, url]) => mode === "sources" ? `${name}：${url}` : name).join("\n");
  await editor.fill((mode === "sources" ? "同时读取这三个明确网址，不先搜索。" : "用三条独立查询同时在网上查这三个东西，尽量选官方来源。")
    + "只给实际读到正文的来源放可点击链接；读不到的另写未核实，不给链接，不靠已有知识或搜索摘要代替取证。\n" + rows);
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
    assert.match(body.replace(/[,，\s]/g, ""), /18316765021690/, "显示实际读取的世界银行原数");
    assert(links.includes(series[1]), "提供实际使用的世界银行来源");
    if (body.includes("部分网页未读到可核对的正文")) {
      // The cloud test environment often cannot directly reach the other
      // sites. Matching measured retrieval counts is checked in the logs.
      assert(cited >= 1, "失败不应抹掉实际读取的官方来源");
    }
    await page.setViewportSize({width:820, height:850});
    assert((await article.innerText()).replace(/[,，\s]/g, "").includes("18316765021690"));
  } else {
    assert.equal(cited, 3, "三个来源应分别有可核对的官网引用；正文须由工具诊断独立确认");
  }
}

module.exports = {webBatchLive};
