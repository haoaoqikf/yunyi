const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function openUI(page, { data, core }) {
  page.setDefaultTimeout(12000);
  const prompt = "解释杠杆实验";
  const editor = page.getByPlaceholder("给云仪发消息…");
  await editor.fill(prompt);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("heading", { name: "杠杆实验原理", exact: true }).waitFor({ timeout: 9000 }).catch(async (error) => {
    console.error((await page.locator("body").innerText()).slice(0, 1200));
    throw error;
  });
  const cancel = page.getByRole("button", { name: "停止回答", exact: true });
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
  await page.getByText(prompt, { exact: true }).waitFor();
  await page.getByRole("heading", { name: "杠杆实验原理", exact: true }).waitFor({ timeout: 9000 }).catch(async (error) => {
    console.error((await page.locator("body").innerText()).slice(0, 1200));
    throw error;
  });
  assert.equal((await timeline()).result.messages.filter((m) => m.role === "用户").length, 1);
  await page.getByText("解释杠杆实验", { exact: true }).waitFor();
  await page.getByPlaceholder("给云仪发消息…").fill("对照记录");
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
  await page.getByPlaceholder("给云仪发消息…").fill("给我画一个流程图吧。");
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
  const firstX = await nodes.first().locator("text").getAttribute("x");
  const firstY = await nodes.first().locator("text").getAttribute("y");
  advance(2);
  let sawHalfNode = false;
  for (let tries = 0; tries < 100; tries++) {
    sawHalfNode = Boolean((await timeline()).result.streaming?.body.includes("使用默认"));
    if (sawHalfNode) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert(sawHalfNode, "测试没有收到未写完的节点");
  await waitCount(nodes, 1);
  advance(3);
  await waitCount(nodes, 2);
  await waitCount(edges, 0);
  assert.equal(await nodes.first().locator("text").getAttribute("x"), firstX);
  assert.equal(await nodes.first().locator("text").getAttribute("y"), firstY);
  advance(4);
  await waitCount(edges, 1);
  assert.equal(await page.getByText("没有工作目录时直接用默认目录。", { exact: true }).count(), 0);
  advance(5);
  await page.getByText("没有工作目录时直接用默认目录。", { exact: true }).waitFor();
  await page.getByText("这段图形未能显示。", { exact: true }).waitFor();
  await editor.fill("画一个流程图吧（坏格式流程图）");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByText("流程图未能生成，请重试。", { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /"component"|FlowNode\(|只用于检查有没有泄漏/);
  assert.equal(await page.evaluate(() => window.__flowRawSeen), false, "流式过程中展示了原始图形声明");
  await page.reload();
  await waitCount(edges, 1);
  assert.doesNotMatch(await page.locator("body").innerText(), /"component"|FlowNode\(|只用于检查有没有泄漏/);
  assert.equal(page.context().pages().length, 1, "声明中禁止打开新窗口的动作");
  console.log("PASS 正式桌面 OpenUI：流式 Markdown、停止重开、图先于图后文字出现、折线图与流程图；模型来源为控制夹具。");
}

module.exports = { openUI };
