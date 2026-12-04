// 在隔离的 Windows WebView2 窗口验证全局授权、取消和撤权。
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");

async function main() {
  const [port, work, output] = process.argv.slice(2);
  assert.ok(/^\d+$/.test(port) && work && output);
  const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
  const report = { scenarios: [] };
  try {
    const page = browser.contexts()[0].pages()[0];
    await page.getByText("本地核心已连接", { exact: true }).waitFor({ timeout: 45000 });
    const editor = page.getByRole("textbox", { name: "消息" });
    const grant = page.getByRole("region", { name: "授权云仪使用全部功能", exact: true });
    const cancel = grant.getByRole("button", { name: "取消任务", exact: true });
    const authorize = grant.getByRole("button", { name: "永久授权全部功能", exact: true });
    const command = async (method, params = {}) => page.evaluate(async ([method, params]) => {
      const reply = await window.__TAURI_INTERNALS__.invoke("core_request", {
        request: { version: 1, kind: "request", id: crypto.randomUUID(), method, params },
      });
      if (reply.error) throw new Error(reply.error);
      return reply.result;
    }, [method, params]);

    async function ask(text) {
      await editor.fill(text);
      await editor.press("Enter");
      await page.getByText(text, { exact: true }).last().waitFor({ timeout: 15000 });
    }

    async function awaitAnswer(text) {
      await page.getByText(text, { exact: true }).last().waitFor({ timeout: 30000 });
    }

    await ask("把结论写到 取消.md");
    await cancel.waitFor({ timeout: 30000 });
    assert.match(await grant.last().innerText(), /当前 Windows 用户权限/);
    assert.equal(await grant.last().getByRole("button").count(), 2);
    await cancel.click();
    await awaitAnswer("任务已取消。");
    await assert.rejects(fs.stat(path.join(work, "取消.md")));
    report.scenarios.push("首次调用取消，无文件副作用");

    await ask("把结论写到 笔记.md");
    await authorize.waitFor({ timeout: 30000 });
    await assert.rejects(fs.stat(path.join(work, "笔记.md")));
    await authorize.click();
    await awaitAnswer("已写入。");
    assert.equal(await fs.readFile(path.join(work, "笔记.md"), "utf8"), "结论");

    await ask("把结论写到 继续.md");
    await awaitAnswer("已继续写入。");
    assert.equal(await fs.readFile(path.join(work, "继续.md"), "utf8"), "结论");
    assert.equal(await authorize.count(), 0);
    report.scenarios.push("全局授权恢复原任务，后续写入无需重复授权");

    await ask("查看你的权限");
    await page.getByRole("region", { name: "当前执行授权", exact: true })
      .getByText("已全局授权", { exact: true }).waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "撤回全部授权", exact: true }).click();
    await page.getByRole("button", { name: "确认撤回", exact: true }).click();
    await awaitAnswer("已撤回全部授权。");

    await ask("把结论写到 撤权.md");
    await authorize.waitFor({ timeout: 30000 });
    await assert.rejects(fs.stat(path.join(work, "撤权.md")));
    await cancel.click();
    assert.equal(await fs.readFile(path.join(work, "笔记.md"), "utf8"), "结论");
    const result = await command("trust.emergency_stop");
    assert.equal(result.revoked, true);
    report.scenarios.push("在原对话查看和撤回，旧文件保留，急停控制通路可用");

    await fs.writeFile(output, JSON.stringify(report, null, 2), "utf8");
    console.log(JSON.stringify(report));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
