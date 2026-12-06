const assert = require("node:assert/strict");

exports.reviewParallel = async function reviewParallel(page, {
  calls, events, ask, record, rpc, docB, pdf, pdfClose, summary, morning, snapshot, id,
}) {
  await ask("返回对话");
  const utilization = "查算力采样，先核对利用率。";
  const queue = "查算力调度，先核对排队数量。";
  const slowText = "算力样本已经收到，正在等待下一批。";
  const queueText = "排队数据已收到：当前有 3 项。";
  const questionIn = async text => (await rpc("timeline")).messages.find(message => message.body === text)?.id;
  const stream = number => page.locator(`#reply-in-progress-${number}`);
  const completed = text => page.locator('article[data-author="assistant"][data-status="完成"]')
    .getByText(text, { exact: true });
  await ask(utilization);
  await page.getByText(slowText, { exact: true }).waitFor();
  const firstQuestion = await questionIn(utilization);
  assert(firstQuestion);
  await ask(queue);
  await page.getByText(queueText, { exact: true }).waitFor();
  const secondQuestion = await questionIn(queue);
  assert(secondQuestion && firstQuestion < secondQuestion);
  const both = (await rpc("timeline")).streams.map(frame => frame.question);
  assert(both.includes(firstQuestion) && both.includes(secondQuestion));
  record(42, "第二条独立问答在第一条未完成时运行", "真实核心同时保留两个 question ID 和各自的流");
  await docB.click();
  await pdf.getByText("1 / 3", { exact: true }).waitFor();
  assert((await rpc("timeline")).streams.some(frame => frame.question === firstQuestion));
  record(43, "第三份资料预览不取消正在运行的问答", "打开复核 PDF，首条问答仍在核心运行；第二条可先完成");
  await pdfClose.click();
  assert((await rpc("timeline")).streams.some(frame => frame.question === firstQuestion));
  record(118, "关预览不终止后台任务", "关闭复核预览后，首条原 question ID 仍然在流");
  await completed(queueText).waitFor();
  await stream(firstQuestion).getByRole("button", { name: "停止回答", exact: true }).waitFor();
  assert.equal(await completed(queueText).evaluate(el => el.closest("article").previousElementSibling?.id), "msg-" + secondQuestion);
  record(44, "后发请求可以先结束且落在自己的问题下", "排队 3 项已完成，而利用率仍有停止按钮");
  await stream(firstQuestion).getByRole("button", { name: "停止回答", exact: true }).click();
  await stream(firstQuestion).getByText("回答中断", { exact: true }).waitFor();
  assert(await completed(queueText).isVisible());
  assert.equal(calls.filter(call => call.method === "chat.stop").at(-1)?.params.question, firstQuestion);
  record(45, "只停止首条任务", "停止请求命中利用率编号；排队结果不变");
  const oldFrame = events.findLast(packet => packet.name === "chat.stream"
    && packet.data?.question === firstQuestion && packet.data.body.includes(slowText));
  assert(oldFrame, "must replay an actual pre-cancellation frame");
  await page.evaluate(packet => window.__deliveryDispatch(packet), oldFrame);
  await stream(firstQuestion).getByText("回答中断", { exact: true }).waitFor();
  assert.equal(await stream(firstQuestion).getByRole("button", { name: "停止回答", exact: true }).count(), 0);
  assert((await rpc("timeline")).streams.every(frame => frame.question !== firstQuestion));
  record(46, "旧流帧在取消后到界面，不恢复渲染", "重放真实取消前的事件，仍显示中断、无停止按钮也无运行流");

  const retryUtilization = "重新查利用率并注明采样频率。";
  await ask(retryUtilization);
  const sampling = "采样口径：每 5 分钟记录一次，连续三点 60%、75%、80%。";
  await completed(sampling).waitFor();
  const replacement = await questionIn(retryUtilization);
  assert(replacement > secondQuestion);
  await stream(firstQuestion).getByText(slowText, { exact: true }).waitFor();
  assert.equal(await stream(firstQuestion).getByRole("button", { name: "停止回答", exact: true }).count(), 0);
  record(47, "新查询有独立记录和采样频率", "重新问得到独立编号，注明每 5 分钟；未验真实采样时间字段", "partial");
  record(41, "可查看算力走势的采样口径", "答复保留三点数据及 5 分钟口径，尚未验趋势图或图表口径控件", "partial");
  const failedQuestion = "再查供应侧的独立队列。";
  await ask(failedQuestion);
  const failed = page.locator('article[data-author="user"]').filter({ hasText: failedQuestion });
  const retry = failed.getByRole("button", { name: "重试", exact: true });
  await retry.waitFor();
  assert(await completed(queueText).isVisible() && await completed(sampling).isVisible());
  record(49, "独立数据请求失败不清掉已完成结果", "受控 HTTP 400 只使供应侧问题可重试，其他答复仍在");
  const failedTurn = await failed.getAttribute("id");
  await retry.click();
  const recovered = completed("补齐故障来源：供应侧队列为 2 项。");
  await recovered.waitFor();
  assert.equal(await recovered.evaluate(el => el.closest("article").previousElementSibling?.id), failedTurn);
  assert.equal(await failed.count(), 1);
  record(50, "只重试失败的数据源", "实际重试回到原 question ID；成功问题未重投");
  await ask("继续当前分析");
  await summary.getByText(morning).waitFor();
  assert.equal((await snapshot()).id, id);
  record(80, "算力查询不串改交付", "回到原 CSV 仍是 960，算力是独立会话轮次；未验独立算力工作台", "partial");

  return { questionIn, stream };
};
