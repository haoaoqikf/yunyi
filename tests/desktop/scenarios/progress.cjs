const assert = require("node:assert/strict");

async function progress(page) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  async function send(text) {
    await input.fill(text);
    await input.press("Enter");
  }
  const pending = page.locator("article[id^='reply-in-progress-']");
  await send("给我一句简单的回答");
  await pending.getByText("等待模型响应", { exact: true }).waitFor();
  assert.equal(await pending.getByText("正在思考", { exact: true }).count(), 0);
  await pending.getByText("收到首段正文。", { exact: true }).waitFor();
  await page.locator("article[id^='msg-'][data-author=assistant]").getByText("收到首段正文。", { exact: true }).waitFor();
  const submit = page.getByRole("button", { name: "发送", exact: true });
  await input.fill("在原对话用可操作的图解释电压变化");
  await submit.click();
  const preview = pending.getByRole("region", { name: "交互演示" });
  const slider = preview.frameLocator("iframe").getByRole("slider", { name: "电压" });
  await slider.waitFor();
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
  await pending.getByRole("button", { name: "停止回答" }).click();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  assert.equal(await slider.inputValue(), "3", "停止回答不得重新挂载或清除已保存的预览");
  assert.equal(await pending.getByRole("button", { name: "停止回答" }).count(), 0);
  await page.reload();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  await pending.getByText("回答中断", { exact: true }).waitFor();
  await slider.waitFor();
  console.log("PASS 等待提示、正文先出现、网页先可操作，停住后保留产物并可重连");
}

module.exports = { progress };
