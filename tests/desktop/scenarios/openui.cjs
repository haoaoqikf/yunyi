const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function openUI(page, { data, core }) {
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
  await page.getByPlaceholder("给云仪发消息…").fill("画目录分支");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("figure", { name: "保存目录" }).waitFor();
  await page.getByText("没有工作目录时直接用默认目录。", { exact: true }).waitFor();
  await page.getByText("这段图形未能显示。", { exact: true }).waitFor();
  const invalidFlow = page.getByText("流程图数据未完整生成。", { exact: true });
  await invalidFlow.nth(3).waitFor();
  assert.equal(await invalidFlow.count(), 4);
  assert.equal(page.context().pages().length, 1, "声明中禁止打开新窗口的动作");
  console.log("PASS 正式桌面 OpenUI：流式 Markdown、停止重开、图先于图后文字出现、折线图与流程图；模型来源为控制夹具。");
}

module.exports = { openUI };
