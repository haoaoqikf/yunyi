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
  await pending.getByText("等待模型响应", { exact: true }).waitFor();
  await businessShot(page, "A01", "first-send-feedback");
  assert.equal(await pending.getByText("正在思考", { exact: true }).count(), 0);
  await pending.getByText("收到首段正文。", { exact: true }).waitFor();
  await page.locator("article[id^='msg-'][data-author=assistant]").getByText("收到首段正文。", { exact: true }).waitFor();
  const answers = page.locator("article[id^='msg-'][data-author=assistant]");
  const simple = answers.filter({hasText:"收到首段正文。"});
  assert.equal(await simple.getByRole("button", {name:"执行过程",exact:true}).count(),0);
  await send("先查历史、后台任务和关注事项，最后做一页汇总网页。");
  const question = page.locator('article[data-author=user]').filter({hasText:"先查历史、后台任务和关注事项"});
  const answer = answers.filter({hasText:"已核对历史、后台任务和关注事项"});
  await answer.getByText(/已核对历史、后台任务和关注事项/).waitFor();
  const completed = answer.getByRole("region",{name:"任务执行",exact:true});
  const toggle = completed.getByRole("button",{name:"执行过程",exact:true});
  await toggle.waitFor();
  assert.equal(await question.locator(".surface-run").count(),0,"执行过程只归到对应回答");
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  await completed.getByText("4 步",{exact:true}).waitFor();
  assert.equal(await completed.getByText("已完成",{exact:true}).count(),0);
  const layout = () => answer.evaluate(el=>{
    const stamp=el.querySelector(".meta time").getBoundingClientRect();
    const body=el.querySelector("[data-message-copy-body]").getBoundingClientRect();
    const run=el.querySelector(".surface-run");
    const box=run.querySelector(".run-toggle").getBoundingClientRect();
    const track=run.querySelector(".run-history");
    return {stamp:stamp.bottom, body:body.top,left:body.left,start:box.left,
      y:box.top,bottom:box.bottom,width:box.width,
      background:getComputedStyle(run).backgroundColor,scroll:getComputedStyle(track).overflowY};
  });
  for (const [width,height,scheme] of [[1440,940,"light"],[390,820,"dark"]]) {
    await page.setViewportSize({width,height});
    await page.emulateMedia({colorScheme:scheme,reducedMotion:scheme==="dark"?"reduce":"no-preference"});
    await question.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.activeElement?.blur());
    const before = await layout();
    assert(before.y>=before.stamp && before.bottom<=before.body && Math.abs(before.start-before.left)<=5,
      "过程要在时间下、正文上并对齐阅读列："+JSON.stringify(before));
    assert.equal(before.background,"rgba(0, 0, 0, 0)");
    assert.equal(before.scroll,"visible","步骤不能另开滚动区");
    await businessShot(page,"T01",`process-collapsed-${scheme}`);
    await page.keyboard.press("Tab");
    await toggle.focus();
    assert(await toggle.evaluate(el=>el.matches(":focus-visible")));
    await toggle.press("Enter");
    const stepList = completed.locator(".run-steps li");
    await stepList.nth(3).waitFor();
    assert.deepEqual(await stepList.locator(".run-step-title").allTextContents(),
      ["搜索对话历史","查看后台任务","查看关注事项","生成网页"]);
    assert.deepEqual(await stepList.locator(".run-step-summary").allTextContents(),
      ["返回 1 条历史记录。","没有已登记的后台任务。","没有已登记的关注事项。","网页已保存，可在回答中打开。"]);
    assert.equal(await toggle.getAttribute("aria-expanded"),"true");
    const after=await layout();
    assert.deepEqual([after.start,after.y,after.width],[before.start,before.y,before.width],"展开只向下增加内容，入口不挪");
    assert(after.body>before.body,"步骤展开在正文之前");
    assert.equal(await completed.getByText("已完成",{exact:true}).count(),0);
    assert.equal(await completed.getByText(/收到首段正文|resource:/).count(),0,"步骤结果不能暴露原始内容或内部资源标识");
    const directional = toggle.locator("[data-motion]");
    await page.waitForFunction(({el, expected}) => el.dataset.motion === expected,
      {el: await directional.elementHandle(), expected: scheme === "dark" ? "static" : "rotate"});
    await page.waitForFunction(el => {
      const transform = getComputedStyle(el).transform;
      return transform !== "none" && new DOMMatrixReadOnly(transform).b > 0.99;
    }, await directional.elementHandle());
    await toggle.evaluate(el=>el.blur());
    await page.mouse.move(1,1);
    await businessShot(page,"T01",`process-expanded-${scheme}`);
    await toggle.press("Escape");
    assert(await toggle.evaluate(el=>el===document.activeElement));
    assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  }
  await page.setViewportSize({width:1360,height:900});
  await page.emulateMedia({colorScheme:null,reducedMotion:null});
  const artifact = answer.getByRole("button", {name:/work-summary\.html/});
  await artifact.click();
  const aside = page.getByRole("complementary", {name:"work-summary.html 资源面板"});
  await aside.frameLocator("iframe").getByRole("heading",{name:"交付验收网页"}).waitFor();
  await toggle.click();
  await completed.locator(".run-steps li").nth(3).waitFor();
  const split = await layout();
  assert(split.y>=split.stamp && split.bottom<=split.body && Math.abs(split.start-split.left)<=5,
    "分栏后步骤仍归在原答复");
  await businessShot(page,"T01","process-expanded-split");
  await toggle.click();
  await aside.getByRole("button",{name:"关闭",exact:true}).click();
  await aside.waitFor({state:"detached"});
  assert(await artifact.evaluate(el=>el===document.activeElement),"关闭预览后归还原链接的焦点");
  console.log("PASS T01 四步历史：时间下方、开始与结果顺序、浅深宽窄与分栏、键盘和系统动效");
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
  const run = pending.getByRole("region", { name: "任务执行", exact: true });
  await run.waitFor();
  assert.equal(await pending.getByRole("button", { name: /^停止(?:回答)?$/ }).count(), 1,
    "同一轮模型输出和工具挂在一个取消令牌上，不能给两个不同名的停止入口");
  const detail = run.getByRole("button", { name: "执行过程",exact:true });
  await detail.click();
  const realSteps = run.locator(".run-steps li");
  await realSteps.first().waitFor();
  assert(await realSteps.count() >= 1);
  assert.equal(await slider.inputValue(), "3", "查看工具过程不清除可先操作的网页");
  await businessShot(page, "T01", "tool-steps-and-preview");
  console.log("PASS T01 展开真实工具进度，网页已可操作且状态不重置");
  await pending.getByRole("button", { name: "停止回答" }).click();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  assert.equal(await slider.inputValue(), "3", "停止回答不得重新挂载或清除已保存的预览");
  assert.equal(await pending.getByRole("button", { name: "停止回答" }).count(), 0);
  await businessShot(page, "A04", "stopped-preserving-preview");
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  await slider.waitFor();
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"),"false","重连后默认折叠");
  await toggle.click();
  await completed.locator(".run-steps").getByText("查看后台任务",{exact:true}).waitFor();
  console.log("PASS 等待提示、正文先出现、网页先可操作，停住后保留产物并可重连");
}

module.exports = { progress };
