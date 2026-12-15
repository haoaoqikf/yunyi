const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");

async function progress(page) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  async function send(text) {
    await input.fill(text);
    await input.press("Enter");
  }
  const pending = page.locator("article[id^='reply-in-progress-']");
  await businessShot(page, "A01", "empty");
  await send("给我一句简单的回答");
  await pending.getByText("正在准备结果…", { exact: true }).waitFor();
  await businessShot(page, "A01", "first-send-feedback");
  assert.equal(await pending.getByText("正在思考", { exact: true }).count(), 0);
  await pending.getByText("收到首段正文。", { exact: true }).waitFor();
  await page.locator("article[id^='msg-'][data-author=assistant]").getByText("收到首段正文。", { exact: true }).waitFor();
  const answers = page.locator("article[id^='msg-'][data-author=assistant]");
  const simple = answers.filter({hasText:"收到首段正文。"});
  assert.equal(await simple.getByRole("button", {name:"执行过程",exact:true}).count(),0);
  await send("先查历史、后台任务和关注事项，最后做一页汇总网页。");
  const answer = answers.filter({hasText:"已核对历史、后台任务和关注事项"});
  await answer.getByText(/已核对历史、后台任务和关注事项/).waitFor();
  assert.equal(await page.locator(".thread [data-author=user]").count(),0);
  assert.equal(await answer.locator(".reply-progress").count(),0);
  assert.equal(await answer.getByRole("button",{name:"执行过程",exact:true}).count(),0);
  await page.getByRole("button",{name:"工作现场",exact:true}).click();
  const work = page.getByRole("region",{name:"工作现场",exact:true});
  const progress = work.getByRole("region",{name:"工作进度",exact:true});
  const detail = progress.getByRole("button",{name:"查看执行步骤（4）"});
  await detail.focus();
  await detail.press("Enter");
  await progress.getByText(/生成网页/).waitFor();
  assert.match(await progress.innerText(), /搜索对话历史.*查看后台任务.*查看关注事项.*生成网页/s);
  await businessShot(page,"T01","steps-in-workspace");
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  const artifact = answer.getByRole("button", {name:/work-summary\.html/});
  await artifact.click();
  const aside = page.getByRole("complementary", {name:"work-summary.html 资源面板"});
  await aside.frameLocator("iframe").getByRole("heading",{name:"交付验收网页"}).waitFor();
  await aside.getByRole("button",{name:"收起",exact:true}).click();
  await aside.waitFor({state:"hidden"});
  assert(await artifact.evaluate(el=>el===document.activeElement),"关闭预览后归还原链接的焦点");
  const submit = page.getByRole("button", { name: "发送", exact: true });
  const readColumn = () => page.locator(".composer").evaluate(el => {
    const { x, width } = el.getBoundingClientRect();
    return [x, width];
  });
  const before = await readColumn();
  await input.fill("在原对话用可操作的图解释电压变化");
  await submit.click();
  const preview = pending.getByRole("region", { name: "交互演示" });
  const slider = preview.frameLocator("iframe").getByRole("slider", { name: "电压" });
  await slider.waitFor();
  assert.deepEqual(await readColumn(), before, "同一轮工具执行不应推移或缩窄普通对话");
  assert.equal(await page.locator(".workspace-progress:visible").count(), 0);
  await slider.press("ArrowRight");
  assert.equal(await slider.inputValue(), "3");
  const dock = await page.evaluate(() => {
    const root = document.scrollingElement;
    window.scrollTo(0, root.scrollHeight);
    return { scrollY, spare: root.scrollHeight - root.clientHeight,
      gap: innerHeight - document.querySelector(".composer").getBoundingClientRect().bottom };
  });
  assert(dock.scrollY === 0 && dock.spare <= 1 && dock.gap >= 0 && dock.gap <= 32,
    "等待模型和内嵌网页生成时，输入框仍应停在窗口底部：" + JSON.stringify(dock));
  await pending.getByText("暂未收到新内容", { exact: true }).waitFor({ timeout: 20_000 });
  await businessShot(page, "A04", "stream-with-preview");
  assert.equal(await pending.getByRole("button", { name: "停止回答",exact:true }).count(),1);
  assert.equal(await pending.getByRole("button",{name:"执行过程",exact:true}).count(),0);
  assert.equal(await slider.inputValue(), "3");
  await pending.getByRole("button", { name: "停止回答" }).click();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  assert.equal(await slider.inputValue(), "3", "停止回答不得重新挂载或清除已保存的预览");
  assert.equal(await pending.getByRole("button", { name: "停止回答" }).count(), 0);
  await businessShot(page, "A04", "stopped-preserving-preview");
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  await slider.waitFor();
  assert.equal(await pending.locator(".reply-progress button").count(),0);
  console.log("PASS 等待提示、正文先出现、网页先可操作，停住后保留产物并可重连");
}

module.exports = { progress };
