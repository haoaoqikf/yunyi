const assert = require("node:assert/strict");

async function acpDefault(page) {
  page.setDefaultTimeout(18000);
  const settings = page.getByRole("button", {name:"设置",exact:true});
  const ready = page.getByText("本地核心已连接", {exact:true});
  const send = async text => {
    const editor = page.getByRole("textbox", {name:"消息"});
    await editor.fill(text);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await editor.press("Enter");
  };
  const say = async (text, reply) => {
    await send(text);
    await page.getByText(reply, {exact:true}).waitFor();
  };
  await ready.waitFor();
  await settings.click();
  await page.getByRole("main", {name:"设置",exact:true}).waitFor();
  assert.equal(await page.getByText("编程执行器", {exact:true}).count(), 0);
  await page.reload();

  await send("让 Codex 检查项目中的单元测试");
  const first = page.locator(".task").filter({hasText:"检查项目中的单元测试"});
  await first.waitFor();
  assert.equal(await first.getByRole("combobox", {name:"本次执行器"}).inputValue(),"codex");
  await first.getByRole("button",{name:"设为默认执行器"}).click();
  await first.getByText("默认执行器已改为 Codex。", {exact:true}).waitFor();
  await page.reload();
  await say("现在默认用哪个编程执行器", "编程委托默认使用 Codex。");

  await send("让 Claude Code 检查项目中的构建脚本");
  const task = page.locator(".task").filter({hasText:"检查项目中的构建脚本"});
  await task.waitFor();
  assert.equal(await task.getByRole("combobox", {name:"本次执行器"}).inputValue(),"claude");
  assert.match(await task.innerText(), /等待确认/);
  const missing = task.getByRole("button", {name:"安装并连接 Claude Code",exact:true});
  if (await missing.isVisible())
    assert.equal(await task.getByRole("button", {name:"确认目录并执行"}).isDisabled(),true);
  if (process.env.YUNYI_ACP_EVIDENCE)
    await page.screenshot({path: process.env.YUNYI_ACP_EVIDENCE});
  await say("现在默认用哪个编程执行器", "编程委托默认使用 Codex。");
  await say("以后编程任务默认用 Claude Code", "编程委托默认使用 Claude Code。");
  await say("清除默认执行器", "已清除默认执行器。下次委托时可在任务卡上选择。");
  await page.reload();
  await say("查看当前默认编程执行器", "还没有设置默认执行器。下次委托时可在任务卡上选择。");
  console.log("PASS acp-default: no settings entry, task default, named override, natural set/query/clear");
}

module.exports = { acpDefault };
