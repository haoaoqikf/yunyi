const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const wide = {width:1440,height:1040};
const narrow = {width:390,height:845};
const order = {data:"D",engineering:"E",interaction:"I"};

async function matrix(group, page, calls) {
  page.setDefaultTimeout(14000);
  await page.setViewportSize(wide);
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const answers = page.locator("article[data-author=assistant][id^='msg-']");
  const completed = [];
  const evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE;
  const lastRequest = method => calls.findLast(call => !method || call.method === method);

  async function ask(prompt, needle) {
    const previous = await answers.last().getAttribute("id",{timeout:600}).catch(()=>null);
    await editor.fill(prompt);
    await editor.press("Enter");
    const target = answers.filter({has:page.getByText(needle,{exact:true})}).last();
    try {
      await target.waitFor();
      assert.notEqual(await target.getAttribute("id"),previous,"当前提示必须对应一次新的持久回答");
      await target.getByText(needle,{exact:true}).waitFor();
    } catch(error) {
      console.error("矩阵场景未就绪", group, prompt, await answers.last().innerText({timeout:1200}).catch(()=>"<无已完成回复>"));
      throw error;
    }
    return target;
  }

  async function shot(id, locator) {
    if (!evidence) return;
    assert.match(id,/^[A-Za-z0-9_-]+$/);
    fs.mkdirSync(evidence,{recursive:true});
    if (locator) {
      const el = await locator.elementHandle();
      await el.evaluate(node => node.scrollIntoView({block:"start",behavior:"instant"}));
    }
    await page.screenshot({path:path.join(evidence,id+".png"),animations:"disabled"});
  }

  async function checkWindowDock(reply) {
    // 当前问题较短时无需滚动；长内容只有主区滚动，外层与控件保持固定。
    const state = await reply.evaluate(el => {
      const root = document.scrollingElement;
      const area = document.querySelector(".thread");
      const dock = document.querySelector(".composer");
      const toolbar = document.querySelector(".toolbar");
      const before = dock.getBoundingClientRect().bottom;
      el.scrollIntoView({block:"start",behavior:"instant"});
      const at = area.scrollTop;
      area.scrollTop = area.scrollHeight;
      const bottom = area.scrollTop;
      area.scrollTop = at;
      window.scrollTo(0,root.scrollHeight);
      return {
        scrollY: window.scrollY,
        documentOverflow: root.scrollHeight - root.clientHeight,
        bodyHeight: area.scrollHeight - area.clientHeight,
        bottom,
        toolbarTop: toolbar.getBoundingClientRect().top,
        dockMove: dock.getBoundingClientRect().bottom - before,
        dockGap: innerHeight - dock.getBoundingClientRect().bottom,
      };
    });
    assert(Math.abs(state.bottom - Math.max(0,state.bodyHeight)) <= 1, "当前回答实际溢出时应能滚到底部");
    assert(state.documentOverflow <= 1 && state.scrollY === 0, "外层页面不得出现第二个滚动区：" + JSON.stringify(state));
    assert(Math.abs(state.toolbarTop) <= 1 && Math.abs(state.dockMove) <= 1 &&
      state.dockGap >= 0 && state.dockGap <= 32, "滚动正文后工具栏与输入框仍留在原位：" + JSON.stringify(state));
  }

  async function checkLayout(reply) {
    await page.waitForFunction(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1, undefined, {timeout:5000});
    const violations = await reply.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return [...el.querySelectorAll("section.panel,figure,.panel-grid,.panel-row,.panel-input,.panel-table")]
        .filter(node => node.getClientRects().length)
        .filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.left < bounds.left - 2 || rect.right > bounds.right + 2;
        })
        .map(node => node.getAttribute("aria-label") || node.className);
    });
    assert.deepEqual(violations,[], "组合面板不得撑破阅读列，表格与工程图可在自己的视口内滚动");
    for (const figure of await reply.getByRole("figure").all()) {
      assert((await figure.getAttribute("aria-label"))?.trim(), "每张图需有可识别的名称");
    }
    for (const panel of await reply.locator("section.panel").all()) {
      assert((await panel.getByRole("button",{name:"展开",exact:true}).count()) <= 1, "不重复展开整组");
    }
  }

  async function verify(id, reply) {
    assert.equal(id,`${order[group]}${String(completed.length+1).padStart(2,"0")}`);
    await page.setViewportSize(wide);
    await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
    await checkLayout(reply);
    if (completed.length >= 1) await checkWindowDock(reply);
    await shot(id+"-wide",reply);
    await page.setViewportSize(narrow);
    await page.emulateMedia({colorScheme:"dark", reducedMotion:"reduce"});
    await checkLayout(reply);
    if (completed.length >= 1) await checkWindowDock(reply);
    await shot(id+"-narrow",reply);
    await page.setViewportSize(wide);
    await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
    completed.push(id);
    console.log("PASS",id);
  }

  await require(`../scenarios/matrix-${group}.cjs`).run({page,ask,verify,shot,lastRequest});
  assert.equal(completed.length,6);
}

module.exports = {matrix};
