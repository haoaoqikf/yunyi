const assert = require("node:assert/strict");

async function acpDefault(page) {
  page.setDefaultTimeout(18000);
  const settings = page.getByRole("button", {name:"设置",exact:true});
  const preferred = page.getByRole("combobox", {name:"默认执行器"});
  const send = async text => {
    const editor = page.getByRole("textbox", {name:"消息"});
    await editor.fill(text);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await editor.press("Enter");
  };
  const expectDefault = async current => {
    await page.waitForFunction(value =>
      [...document.querySelectorAll(".acp-settings select")].some(select => select.value === value),
    current);
    assert.equal(await preferred.inputValue(),current);
  };
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  await settings.click();
  await preferred.selectOption("codex");
  await page.getByText("默认执行器已改为 Codex。", {exact:true}).waitFor();
  await page.reload();
  await settings.click();
  await expectDefault("codex");
  await page.reload();
  await send("让 Claude Code 检查项目中的单元测试");
  const task = page.locator(".task").filter({hasText:"检查项目中的单元测试"});
  await task.waitFor();
  assert.equal(await task.getByRole("combobox", {name:"本次执行器"}).inputValue(),"claude");
  assert.match(await task.innerText(), /等待确认/);
  const missing = task.getByRole("button", {name:"安装并连接"});
  if (await missing.isVisible())
    assert.equal(await task.getByRole("button", {name:"确认目录并执行"}).isDisabled(),true);
  await send("以后编程任务默认用 Claude Code");
  await settings.click();
  await expectDefault("claude");
  console.log("PASS acp-default: persisted selection, explicit override, missing guard, natural preference");
}

module.exports = { acpDefault };
