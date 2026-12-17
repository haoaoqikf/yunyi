const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function releaseReview(page, { calls, data, request, disconnect, reconnect, restart }) {
  page.setDefaultTimeout(18000);
  await page.setViewportSize({ width: 1440, height: 950 });
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const send = async prompt => { await editor.fill(prompt); await editor.press("Enter"); };
  const classify = "发布评审甲：根据测试日志和变更清单分类发布失败项，先不部署。";
  const flow = "发布评审乙：根据发布手册画一个发布流程图，先不部署。";
  const report = "发布评审丙：生成可下载的发布评审报告，先不部署。";
  const crash = "发布评审丁：生成另一份发布评审报告，先不部署。";
  const retryFlow = "发布评审戊：画一个发布流程图，只做流程图。";
  const combined = "发布评审己：分别归类失败项、画一个发布流程图并做一份评审报告；不得部署。";
  const draft = "给评审人的备注还没有写完，不发送";
  const handbook = "release-handbook.pdf";
  const rollback = "rollback-handbook.pdf";
  const panel = name => page.getByRole("complementary", { name: name + " 资源面板", exact: true });
  const open = (pane, name) => pane.getByRole("button", { name: new RegExp(name) });
  const article = (role, prompt) => page.locator(`article[data-author='${role}']`).filter({ hasText: prompt });
  const log = () => fs.existsSync(path.join(data, "release-requests"))
    ? fs.readFileSync(path.join(data, "release-requests"), "utf8").trim().split("\n") : [];
  const seen = async word => {
    for (let i = 0; i < 100; i++) {
      if (log().includes(word)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("没有收到模型请求：" + word);
  };
  const timeline = async () => {
    const r = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
    assert.equal(r.error, undefined);
    return r.result;
  };

  const history = page.getByRole("region", { name: "历史记录" });
  const search = history.getByRole("searchbox", { name: "搜索历史", exact: true });
  async function openHistoryFile(name, preserveDraft = false) {
    await send("打开历史");
    if (preserveDraft) await editor.fill(draft);
    await search.fill(name);
    await history.getByRole("button", { name: "查看详情：" + name, exact: true }).click();
    await history.getByRole("button", { name, exact: true }).click();
  }

  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await openHistoryFile(handbook);
  const pdf = panel(handbook);
  await pdf.getByText("1 / 8", { exact: true }).waitFor();
  for (let next = 2; next <= 8; next++) {
    await open(pdf, "下一页").click();
    await pdf.getByText(next + " / 8", {exact: true}).waitFor();
  }
  await open(pdf, "放大").click();
  await pdf.getByText("125%", { exact: true }).waitFor();
  await page.evaluate(() => {
    window.__releaseRawSeen = false;
    new MutationObserver(() => {
      window.__releaseRawSeen ||= /"nodes"|"edges"|missing-release-node/.test(document.body.innerText);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  await send(["并行处理：", "- " + classify, "- " + flow, "- " + report].join("\n"));
  await Promise.all(["classify", "flow", "report"].map(seen));
  const before = await timeline();
  const id = input => before.messages.find(m => m.body === input).id;
  const flowId = id(flow);
  const reportId = id(report);
  assert(before.streams.some(s => s.question === flowId));
  assert(before.streams.some(s => s.question === reportId));
  await article("assistant", "已归类：2 项接口回归失败、1 项环境波动。禁止部署。").waitFor({ state: "attached" });
  assert.equal(await pdf.isVisible(), true, "完成并行分支不应抢占正在阅读的手册");
  const board = page.getByRole("region", { name: "任务", exact: true });
  const back = page.getByRole("button", {name:"返回对话",exact:true});
  await send("打开任务面板");
  await editor.fill(draft);
  const activeFlow = board.getByRole("region", { name: "当前任务", exact: true }).getByRole("listitem").filter({ hasText: flow });
  await activeFlow.waitFor();
  await disconnect();
  await board.getByText(/本地核心未连接/).waitFor();
  assert.equal(await activeFlow.getByRole("button", { name: "停止", exact: true }).isDisabled(), true);
  reconnect();
  await board.getByRole("button", { name: "重新连接", exact: true }).click();
  await activeFlow.getByRole("button", { name: "停止", exact: true }).click();
  await board.getByText("近期记录",{exact:false}).first().click();
  await board.getByRole("region", { name: "近期运行", exact: true }).getByRole("listitem").filter({ hasText: flow })
    .getByText("已停止", { exact: true }).waitFor();
  await back.click();
  assert.deepEqual(calls.filter(c => c.method === "chat.stop").map(c => c.params.question), [flowId]);

  await openHistoryFile(rollback, true);
  await panel(rollback).getByText("1 / 2", { exact: true }).waitFor();
  fs.writeFileSync(path.join(data, "report-ready"), "ready");
  const reportReply = page.locator("article[data-author=assistant][data-status=完成]").filter({ hasText: "发布评审报告已经生成，未执行部署。" });
  await reportReply.waitFor({ state: "attached" });
  assert.equal((await reportReply.getAttribute("data-status")), "完成");
  const reportMessageId = Number((await reportReply.getAttribute("id")).slice(4));
  assert.equal((await timeline()).messages.find(m => m.id === reportMessageId).reply_to, reportId);
  assert.equal(await panel(rollback).isVisible(), true, "晚到的报告不能抢走用户当前打开的回滚手册");
  assert.equal(await editor.inputValue(), draft);

  await page.setViewportSize({ width: 520, height: 740 });
  await openHistoryFile(handbook, true);
  await pdf.getByText("8 / 8", { exact: true }).waitFor();
  await pdf.getByText("125%", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), draft);

  await open(pdf, "收起").click();
  await send(retryFlow);
  const replyView = page.getByRole("region", { name: "当前回答", exact: true });
  const retry = replyView.getByRole("button", { name: "重试", exact: true });
  await retry.waitFor();
  assert.match(await replyView.innerText(), /图形未能生成/);
  await retry.click();
  const fixed = page.locator("[data-diagram-node]").getByText("等待人工评审", { exact: true });
  await fixed.waitFor();
  assert.equal((await timeline()).messages.filter(m => m.body === retryFlow).length, 1);
  assert.equal(await page.evaluate(() => window.__releaseRawSeen), false, "坏图参数泄漏进文字");
  assert.equal(log().filter(x => x === "classify").length, 1);
  assert.equal(log().filter(x => x === "report").length, 2, "报告初次生成只应运行一次工具和一次工具后的收尾");
  assert.equal(calls.filter(c => c.method === "chat.retry").length, 1);

  await send(combined);
  const combinedReply = article("assistant", "综合评审已保存：按变更清单核对失败项，再等待人工评审。");
  const repair = combinedReply.getByRole("button", { name: "重试流程图", exact: true });
  await repair.waitFor();
  const combinedId = Number((await combinedReply.getAttribute("id")).slice(4));
  const oldReply = (await timeline()).messages.find(m => m.id === combinedId);
  assert.equal(oldReply.detail.retry_flowchart, true);
  assert.equal(oldReply.resources.filter(r => r.name === "combined-release.md").length, 1);
  assert.equal(log().filter(x => x === "combined").length, 2, "不自动重放原业务");
  assert.equal(log().filter(x => x === "auto-repair").length, 1, "只以专用补图工具尝试自动恢复");
  await repair.click();
  await combinedReply.locator("[data-diagram-node]").getByText("等待人工评审", { exact: true }).waitFor();
  await repair.waitFor({ state: "detached" });
  const repairedReply = (await timeline()).messages.find(m => m.id === combinedId);
  assert.equal(repairedReply.body, oldReply.body);
  assert.deepEqual(repairedReply.resources, oldReply.resources, "报告资源引用不能替换或生成新版本");
  assert.equal(repairedReply.detail.retry_flowchart, undefined);
  assert.equal(log().filter(x => x === "combined").length, 3);
  assert.deepEqual(calls.filter(c => c.method === "chat.retry_flowchart").map(c => c.params.id), [combinedId]);
  const duplicate = await request({ version: 1, kind: "request", id: randomUUID(),
    method: "chat.retry_flowchart", params: { id: combinedId } });
  assert(duplicate.error, "已成功补好的流程图不允许再次创建");
  assert.equal(log().filter(x => x === "combined").length, 3);

  await send(crash);
  await article("assistant", "写报告前先核对版本。").waitFor();
  await editor.fill(draft);
  await restart({ crash: true });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await send("打开任务面板");
  await editor.fill(draft);
  await board.getByRole("region", { name: "未完成任务", exact: true }).getByRole("listitem").filter({ hasText: crash })
    .getByText("已中断", { exact: true }).waitFor();
  await back.click();
  assert.equal(await editor.inputValue(), draft);
  assert.equal(log().filter(x => x === "interrupted").length, 1);
  await openHistoryFile("release-review.md", true);
  await panel("release-review.md").getByText("发布评审报告", { exact: true }).waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), panel("release-review.md").getByRole("link", { name: "下载文件", exact: true }).click()]);
  assert.equal(download.suggestedFilename(), "release-review.md");
  assert.equal(fs.readFileSync(await download.path(), "utf8"), "# 发布评审报告\n\n不部署；2 项接口回归失败。");
  assert.equal(log().filter(x => x === "report").length, 2);
  console.log("PASS 发布评审：并行、坏图、断线/单停、报告晚到、PDF 历史/缩放、仅重试坏图、断电不重放及旧报告打开");
}

module.exports = { releaseReview };
