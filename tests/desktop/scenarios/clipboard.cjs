const { businessShot } = require("../support/business-evidence.cjs");
/** 在实际输入框里粘贴并验值，不替换 Clipboard API 或只检查点击。 */
const assert = require("node:assert/strict");

async function clipboard(page, { alreadyDelivered = false } = {}) {
  const question = "做个网页给我看";
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  await editor.waitFor();
  if (!alreadyDelivered) {
    await editor.fill(question);
    await editor.press("Enter");
  }
  const user = page.locator('article[data-author="user"]', { hasText: question }).first();
  const reply = page.locator('article[data-author="assistant"]', { hasText: "网页已生成，可以预览。" }).first();
  const source = reply.getByText("网页已生成，可以预览。", { exact: true });
  const menu = page.getByRole("menu", { name: "所选文字" });
  await source.waitFor();
  async function paste(expected) {
    await editor.fill("");
    await editor.focus();
    await editor.press("Control+V");
    assert.equal(await editor.inputValue(), expected);
  }
  await page.evaluate(() => {
    window.__copyContext = [];
    document.addEventListener("contextmenu", (event) => {
      window.__copyContext.push(event.defaultPrevented);
    });
  });

  const toolbar = page.locator(".toolbar");
  assert.equal(await toolbar.getAttribute("data-native-caption"), alreadyDelivered ? "true" : null);
  assert.equal(await toolbar.locator(".brand").count(), alreadyDelivered ? 0 : 1,
    "安装版不重复标题，网页验收仍显示应用品牌");
  const bounds = await toolbar.boundingBox();
  assert(bounds, "工具区须始终可见");
  await toolbar.click({ button: "right", position: {x: bounds.width / 2, y: bounds.height / 2} });
  assert.equal(await menu.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.__copyContext), [true]);
  console.log("PASS 无选区右键被应用接管，不显示操作项");

  const expected = "网页已生成";
  await source.scrollIntoViewIfNeeded();
  const point = await source.evaluate((node, length) => {
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const {left, right, top, bottom} = range.getBoundingClientRect();
    return [(left + right) / 2, (top + bottom) / 2];
  }, expected.length);
  // 原生 Windows 测试也走实际右键动作，不通过 dispatchEvent 模拟。
  await page.mouse.click(point[0], point[1], { button: "right" });
  const item = menu.getByRole("menuitem", { name: "复制", exact: true });
  await item.waitFor();
  assert.equal(await menu.getByRole("menuitem").count(), 1);
  await businessShot(page, "S06", "selection-menu");
  await page.waitForFunction(node => node === document.activeElement, await item.elementHandle());
  await item.press("Enter");
  await menu.waitFor({ state: "detached" });
  await paste(expected);

  await editor.fill("前缀选中的草稿后缀");
  await editor.focus();
  await editor.evaluate(node => node.setSelectionRange(2, 7));
  // The app opens this same context menu from a keyboard context-menu event.
  await editor.dispatchEvent("contextmenu", { button: 2, clientX: 0, clientY: 0 });
  await item.waitFor();
  await page.waitForFunction(node => node === document.activeElement, await item.elementHandle());
  await item.press("Control+C");
  await menu.waitFor({ state: "detached", timeout: 2500 });
  await page.waitForFunction(node => node === document.activeElement, await editor.elementHandle());
  assert.equal(await editor.inputValue(), "前缀选中的草稿后缀", "复制不修改原草稿");
  await paste("选中的草稿");

  await source.scrollIntoViewIfNeeded();
  await source.evaluate(node => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 2);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press("Control+C");
  await paste("网页");
  console.log("PASS 选区右键只有复制，实际粘贴文本正确；Ctrl+C / Ctrl+V 保持正常");

  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  const userCopy = user.getByRole("button", { name: "复制提问", exact: true });
  await userCopy.focus();
  assert.equal(await userCopy.evaluate(node => getComputedStyle(node.parentElement).opacity), "1");
  const userTime = user.locator("time");
  const before = await userTime.boundingBox();
  await userCopy.press("Enter");
  const success = user.getByRole("status").filter({ hasText: "已复制" });
  await success.waitFor();
  assert.equal(await userCopy.getAttribute("title"), "已复制");
  assert.equal(await success.evaluate(el => el.classList.contains("sr-only")), true,
    "复制成功只显示原位勾号，屏幕阅读器仍能收到文字");
  const after = await userTime.boundingBox();
  const action = await userCopy.boundingBox();
  assert.deepEqual(after, before, "复制状态不会挤动时间");
  assert(after.x + after.width <= action.x, "时间与复制按钮分别占位");
  await userCopy.click();
  await success.waitFor();
  await businessShot(page, "S06", "user-copy-feedback");
  await paste(question);

  await reply.hover();
  assert.equal(await reply.getByRole("button", { name: "复制回答", exact: true }).count(),0);
  const replyActions = reply.getByRole("button", { name: "回答操作", exact: true });
  await replyActions.press("Enter");
  await page.getByRole("menuitem", { name: "复制全文", exact: true }).press("Enter");
  await reply.getByRole("status").filter({ hasText: "已复制" }).waitFor();
  await businessShot(page, "A02", "rich-reply-copy-feedback");
  // 仅保留渲染过的正文；不能带 Markdown 星号、资源入口或图形协议。
  await paste("网页已生成，可以预览。\n\n校验代码：\n\nfor i in range(2):\n    print(i)");
  await editor.fill("");
  console.log("PASS 提问复制与回答菜单复制，保留段落、代码缩进与换行");

  if (!alreadyDelivered) {
    const item = menu.getByRole("menuitem", { name: "复制", exact: true });
    await page.evaluate(() => {
      const clipboard = navigator.clipboard;
      const original = clipboard.writeText.bind(clipboard);
      clipboard.writeText = async value => {
        clipboard.writeText = original;
        const actualWrite = original(value);
        void actualWrite.catch(() => {});
        await new Promise(resolve => { window.__finishFirstCopy = resolve; });
        return actualWrite;
      };
    });
    await editor.fill("第一份待复制内容");
    await editor.evaluate(el=>el.setSelectionRange(0,3));
    await editor.dispatchEvent("contextmenu", {button:2, clientX:0, clientY:0});
    await item.press("Enter");
    await page.waitForFunction(() => typeof window.__finishFirstCopy === "function");
    try {
      await editor.fill("第二份新的选区");
      await editor.evaluate(el=>el.setSelectionRange(0,3));
      await editor.dispatchEvent("contextmenu", {button:2, clientX:0, clientY:0});
      await item.waitFor();
    } finally { await page.evaluate(()=>window.__finishFirstCopy()); }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await menu.count(),1,"此前复制晚回执不能关掉后来打开的选区菜单");
    assert(await item.evaluate(el=>el===document.activeElement),"新菜单保留键盘焦点");
    await item.press("Enter");
    await menu.waitFor({state:"detached"});
    await paste("第二份");
    console.log("PASS 延迟的复制回执不关闭新选区菜单，第二次实际粘贴正确");
  }
}
module.exports = { clipboard };
