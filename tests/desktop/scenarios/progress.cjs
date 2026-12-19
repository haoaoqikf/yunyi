const { businessShot } = require("../support/business-evidence.cjs");
const assert = require("node:assert/strict");

async function progress(page, {holdResponse}) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  async function send(text) {
    await input.fill(text);
    await input.press("Enter");
  }
  const status = page.locator(".command-status");
  const stop = status.getByRole("button", {name:"停止",exact:true});
  const pending = page.locator("article[id^='reply-in-progress-']");
  await businessShot(page, "A01", "empty");
  const dockBox = () => page.locator(".composer").boundingBox();
  const idle = await dockBox();
  await input.fill("第一行\n第二行\n第三行");
  await input.press("End");
  const typing = await dockBox();
  assert(typing.height > idle.height + 20 && Math.abs(typing.x-idle.x) <= 1 &&
    Math.abs(typing.width-idle.width) <= 1 && Math.abs(typing.y+typing.height-idle.y-idle.height) <= 1,
    "三行草稿只向上扩展，底边和宽度保持不动");
  assert.equal(await input.evaluate(el=>getComputedStyle(el.closest(".composer")).outlineWidth), "1px",
    "聚焦使用单细线，避免给输入框二次描边");
  await input.fill("");
  const started = Date.now();
  await send("给我一句简单的回答");
  await status.getByText("正在处理", { exact: true }).waitFor();
  const immediate = Date.now()-started;
  assert(immediate < 900, "操作反馈应先于模型输出");
  assert.equal(await pending.count(),0,"等待时不插入空回答");
  await stop.waitFor();
  await businessShot(page, "A01", "first-send-feedback");
  assert.equal(await pending.getByText("正在思考", { exact: true }).count(), 0);
  await pending.getByText("收到首段正文。", { exact: true }).waitFor();
  await page.locator("article[id^='msg-'][data-author=assistant]").getByText("收到首段正文。", { exact: true }).waitFor();
  const answers = page.locator("article[id^='msg-'][data-author=assistant]");
  const simple = answers.filter({hasText:"收到首段正文。"});
  assert.equal(await simple.getByRole("button", {name:"执行过程",exact:true}).count(),0);
  await send("先查历史、后台任务和关注事项，最后做一页汇总网页。");
  await status.locator('[role="status"]').filter({hasText:/处理|搜索|查看|生成|准备/}).waitFor();
  assert(await simple.isVisible(),"前一份结果应一直保留到新结果就绪");
  const answer = answers.filter({hasText:"已核对历史、后台任务和关注事项"});
  await answer.getByText(/已核对历史、后台任务和关注事项/).waitFor();
  assert.equal(await page.locator(".thread [data-author=user]").count(),0);
  assert.equal(await answer.getByRole("button",{name:"停止",exact:true}).count(),0);
  assert.equal(await answer.getByRole("button",{name:"执行过程",exact:true}).count(),0);
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看工作现场"); await input.press("Enter"); }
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
    const { x, width, bottom } = el.getBoundingClientRect();
    return [x, width, bottom];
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
  await page.setViewportSize({width:620,height:810});
  await stop.waitFor();
  const activeBounds = await status.boundingBox();
  const attached = await dockBox();
  assert(await status.getAttribute("data-executing") === "true" &&
    Math.abs(activeBounds.x-attached.x) <= 1 && Math.abs(activeBounds.width-attached.width) <= 1 &&
    Math.abs(activeBounds.y+activeBounds.height-attached.y) <= 1,
    "窄窗的前台状态带紧贴输入框并保持其宽度");
  const narrow = await readColumn();
  assert(narrow[0]>=0 && narrow[0]+narrow[1]<=620,"窄窗输入和操作不横向溢出");
  assert.equal(await page.getByRole("button",{name:"停止",exact:true}).count(),1);
  await businessShot(page,"A04","command-status-narrow");
  await page.setViewportSize({width:1360,height:900});
  await businessShot(page, "A04", "stream-with-preview");
  assert.equal(await pending.getByRole("button", { name: "停止",exact:true }).count(),0);
  assert.equal(await pending.getByRole("button",{name:"执行过程",exact:true}).count(),0);
  assert.equal(await slider.inputValue(), "3");
  await input.fill("补充：保留这个草稿。");
  const heldStop = holdResponse(({method})=>method==="chat.stop", {holdEvents:true});
  await stop.press("Enter");
  await heldStop.arrived;
  const focusedImmediately = await input.evaluate(el=>el===document.activeElement);
  try {
    await slider.focus();
    assert(await page.evaluate(()=>document.activeElement?.tagName==="IFRAME"),
      "停止请求尚未返回时，应可继续操作网页");
  } finally { heldStop.release(); }
  await pending.getByText("回答中断", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".command-status")?.getAttribute("data-active")!=="true");
  // Allow completion callbacks from the local timeline refresh to run.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await page.evaluate(()=>document.activeElement?.tagName==="IFRAME"),
    "停止响应不能抢走用户后来选择的网页控件焦点");
  assert(focusedImmediately,"按 Enter 停止时立即把焦点交回输入框");
  assert.equal(await input.inputValue(), "补充：保留这个草稿。", "停止不清除执行期间写下的草稿");
  assert.equal(await slider.inputValue(), "3", "停止指令不得重新挂载或清除已保存的预览");
  assert.equal(await stop.count(), 0);
  await businessShot(page, "A04", "stopped-preserving-preview");
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  await slider.waitFor();
  assert.equal(await stop.count(),0);
  await send("建立后台任务，每小时查验，不需要通知");
  await status.getByText("已交给后台",{exact:true}).waitFor();
  const backgroundProgress = status.getByRole("button",{name:"查看进度",exact:true});
  assert.equal(await status.getAttribute("data-executing"), null, "后台交付提示独立于前台状态带");
  await backgroundProgress.focus();
  await page.waitForTimeout(8300);
  assert(await backgroundProgress.isVisible(), "正在用键盘操作的后台任务快捷入口不应到时消失");
  assert(await backgroundProgress.evaluate(el=>el===document.activeElement), "查看进度必须保留焦点");
  await page.keyboard.press("Enter");
  await page.getByText("每小时查验",{exact:true}).first().waitFor();
  console.log("PASS 等待提示、正文先出现、网页先可操作，停住后保留产物并可重连，首个状态 "+immediate+"ms");
}

module.exports = { progress };
