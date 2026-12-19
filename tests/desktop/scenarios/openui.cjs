const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function openUI(page, { data, core }) {
  page.setDefaultTimeout(12000);
  const prompt = "解释杠杆实验";
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  await editor.fill(prompt);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("heading", { name: "杠杆实验原理", exact: true }).waitFor({ timeout: 9000 }).catch(async (error) => {
    console.error((await page.locator("body").innerText()).slice(0, 1200));
    throw error;
  });
  const cancel = page.getByRole("button", { name: "停止", exact: true });
  await cancel.click();
  const timeline = () => core.request({
    version: 1, kind: "request", id: "openui-check-" + Math.random(), method: "timeline", params: {},
  });
  let rows;
  for (let tries = 0; tries < 120; tries++) {
    rows = (await timeline()).result.messages;
    if (rows.some((m) => m.body === prompt && m.status === "已取消")) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(rows.filter((m) => m.role === "用户").length, 1);
  assert.equal(rows.find((m) => m.body === prompt).status, "已取消");
  await page.reload();
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await editor.fill("查看连续对话");
  await editor.press("Enter");
  const history = page.getByRole("region", {name:"连续对话", exact:true});
  await history.getByText(prompt, { exact: true }).waitFor();
  await history.getByRole("heading", { name: "杠杆实验原理", exact: true }).waitFor({ timeout: 9000 }).catch(async (error) => {
    console.error((await page.locator("body").innerText()).slice(0, 1200));
    throw error;
  });
  assert.equal((await timeline()).result.messages.filter((m) => m.role === "用户").length, 1);
  await page.getByText("解释杠杆实验", { exact: true }).waitFor();
  await page.getByRole("textbox", {name:"消息", exact:true}).fill("画一张折线图对照记录");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("heading", { name: "对照记录的趋势" }).waitFor();
  await page.locator("[data-yunyi-openui]")
    .getByRole("figure", { name: "每月记录" }).waitFor();
  assert.equal(await page.getByText("三月记录最多。", { exact: true }).count(), 0);
  fs.writeFileSync(path.join(data, "advance-1"), "");
  await page.getByText("三月记录最多。", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("figure", { name: "每月记录" }).waitFor();
  fs.unlinkSync(path.join(data, "advance-1"));
  await page.getByRole("textbox", {name:"消息", exact:true}).fill("给我画一个流程图吧。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.evaluate(() => {
    window.__flowRawSeen = false;
    const observe = () => {
      window.__flowRawSeen ||= /"component"|FlowNode\(|只用于检查有没有泄漏/.test(document.body.innerText);
    };
    new MutationObserver(observe).observe(document.body, { childList: true, subtree: true, characterData: true });
    observe();
  });
  const figure = page.locator("[data-yunyi-openui]").getByRole("figure", { name: "保存目录" });
  const nodes = figure.locator("[data-diagram-node]");
  const edges = figure.locator("[data-diagram-edge]");
  const advance = (stage) => fs.writeFileSync(path.join(data, `advance-${stage}`), "");
  const waitCount = async (locator, count) => {
    if (count) await locator.nth(count - 1).waitFor({ state: "attached" }).catch(async (error) => { console.error(await page.locator("body").innerText()); throw error; });
    assert.equal(await locator.count(), count);
  };
  await figure.waitFor();
  await waitCount(nodes, 0); // 标题和画布先于第一个节点
  advance(1);
  await waitCount(nodes, 1);
  await waitCount(edges, 0);
  const positionOf = node => {
    const box = node.getBoundingClientRect(), view = node.closest(".flow-viewport").getBoundingClientRect();
    return [Math.round(box.left - view.left), Math.round(box.top - view.top)];
  };
  const firstPosition = await nodes.first().evaluate(positionOf);
  advance(2);
  for (let tries = 0; tries < 100 && !fs.existsSync(path.join(data, "visual-sent-2")); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert(fs.existsSync(path.join(data, "visual-sent-2")), "测试没有送出未写完的节点");
  assert.doesNotMatch((await timeline()).result.streams?.[0]?.body ?? "", /使用默认|"nodes"/);
  await waitCount(nodes, 1);
  advance(3);
  await waitCount(nodes, 2);
  await waitCount(edges, 0);
  assert.deepEqual(await nodes.first().evaluate(positionOf), firstPosition);
  advance(4);
  await waitCount(edges, 1);
  assert.equal(await page.getByText("没有工作目录时直接用默认目录。", { exact: true }).count(), 0);
  advance(5);
  await page.getByText("没有工作目录时直接用默认目录。", { exact: true }).waitFor();
  await editor.fill("给我做一个表格，比较保存位置");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("table", { name: "保存位置" }).waitFor();
  await page.getByText("结果可以排序。", { exact: true }).waitFor();
  for (let stage = 1; stage <= 5; stage++) fs.unlinkSync(path.join(data, `advance-${stage}`));
  const cancelFlow = "画一个流程图（中途停止流程图）";
  await editor.fill(cancelFlow);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const stoppedFigure = page.getByRole("figure", { name: "中途停止示例" });
  await stoppedFigure.waitFor();
  advance(1);
  await waitCount(stoppedFigure.locator("[data-diagram-node]"), 1);
  await page.getByRole("button", { name: "停止", exact: true }).click();
  for (let tries = 0; tries < 120; tries++) {
    rows = (await timeline()).result.messages;
    if (rows.some((m) => m.body === cancelFlow && m.status === "已取消")) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(rows.find((m) => m.body === cancelFlow)?.status, "已取消");
  await page.reload();
  await waitCount(stoppedFigure.locator("[data-diagram-node]"), 1);
  await waitCount(stoppedFigure.locator("[data-diagram-edge]"), 0);
  await page.evaluate(() => {
    const prior = window.__flowRawSeen ?? false;
    window.__flowRawSeen = prior;
    new MutationObserver(() => {
      window.__flowRawSeen ||= /"component"|FlowNode\(|只用于检查有没有泄漏/.test(document.body.innerText);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  for (const defect of ["额外字段", "悬空连线", "非法形状", "重复节点", "重复连线", "参数截断"]) {
    const input = `画一个流程图吧（坏格式流程图：${defect}）`;
    await editor.fill(input);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    let questionId;
    for (let attempt = 0; attempt < 100 && !questionId; attempt++) {
      questionId = (await timeline()).result.messages.find(row => row.body === input && row.status === "失败")?.id;
      if (!questionId) await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(questionId, "无效图形应绑定到本轮失败记录");
    const turn = page.locator(`#msg-${questionId}[data-result="action"]`);
    await turn.getByRole("button", { name: "重试", exact: true }).waitFor();
    assert.match(await turn.innerText(), /图形未能生成|模型达到单次输出上限/);
  }
  assert.doesNotMatch(await page.locator("body").innerText(), /"component"|FlowNode\(|只用于检查有没有泄漏/);
  assert.equal(await page.evaluate(() => window.__flowRawSeen), false, "流式过程中展示了原始图形声明");
  await page.reload();
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await waitCount(edges, 1);
  assert.doesNotMatch(await page.locator("body").innerText(), /"component"|FlowNode\(|只用于检查有没有泄漏/);
  assert.equal(page.context().pages().length, 1, "声明中禁止打开新窗口的动作");
  console.log("PASS 正式桌面 OpenUI：流式 Markdown、停止重开、图先于图后文字出现、折线图与流程图；模型来源为控制夹具。");
}

module.exports = { openUI };
