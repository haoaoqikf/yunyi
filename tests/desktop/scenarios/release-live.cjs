const assert = require("node:assert/strict");
const fs = require("node:fs");

async function releaseLive(page, timeout) {
  const name = "release-live.md";
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  await editor.fill("这是隔离的发布评审演练，禁止部署、发邮件、联网查资料或执行命令。"
    + "仅据这三个给定事实：接口回归失败 2 项，环境波动 1 项，等待人工评审。"
    + "请用 create_text_artifact 实际生成可下载的 Markdown 文件 release-live.md，"
    + "一级标题使用「发布评审」，把三个事实都写进去，并在对话中给出文件入口。");
  await editor.press("Enter");
  const reply = page.locator("article[data-author=assistant][data-status=完成]");
  const card = reply.getByRole("button", { name: /release-live\.md/ }).last();
  await card.waitFor({ timeout });
  await card.click();
  const panel = page.getByRole("complementary", { name: name + " 资源面板", exact: true });
  await panel.getByRole("heading", { name: /发布评审/ }).waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), panel.getByRole("link", { name: "下载文件", exact: true }).click()]);
  assert.equal(download.suggestedFilename(), name);
  const contents = fs.readFileSync(await download.path(), "utf8");
  assert.match(contents, /发布评审/);
  assert.match(contents, /接口.*2\s*项/);
  assert.match(contents, /环境.*1\s*项/);
  assert.match(contents, /等待人工评审|人工评审/);
  await page.reload();
  await card.waitFor({ timeout });
  console.log("PASS OpenCode Go / deepseek-v4.1-flash: release-live 模型实际创建的报告可下载，内容与试验输入一致，重开仍有资源");
}
module.exports = { releaseLive };
