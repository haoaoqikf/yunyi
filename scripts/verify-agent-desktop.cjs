// 在已配置假供应商的隔离窗口里复核批准、拒绝与取消三种本地执行决定的界面行为。
// 调用方式见 docs/V1-VERIFICATION.md，需要 playwright-core。
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");

async function main() {
  const [port, work, output] = process.argv.slice(2);
  assert.ok(
    /^\d+$/.test(port) && work && output,
    "用法：node scripts/verify-agent-desktop.cjs <本机端口> <工作目录> <报告文件>",
  );
  const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
  const report = { scenarios: [] };
  try {
    const page = browser.contexts()[0].pages()[0];
    await page
      .getByText("本地核心已连接", { exact: true })
      .waitFor({ timeout: 45000 });
    const history = () =>
      page.evaluate(async () => {
        const request = {
          version: 1,
          kind: "request",
          id: crypto.randomUUID(),
          method: "timeline",
          params: {},
        };
        return (
          await window.__TAURI_INTERNALS__.invoke("core_request", { request })
        ).result;
      });
    const editor = page.getByRole("textbox", { name: "消息" });
    assert.equal(await editor.inputValue(), "", "窗口已有草稿，请保留原稿");
    const panel = page.locator('section[aria-label="本地执行"]');
    const approvals = page.locator(".agent-approvals");
    const activity = page.locator(".agent-activity");

    async function ask(text) {
      await editor.fill(text);
      await editor.press("Enter");
      const user = page
        .locator('article[data-author="user"]')
        .filter({ has: page.getByText(text, { exact: true }) })
        .last();
      await user.waitFor({ timeout: 15000 });
      return Number((await user.getAttribute("id")).slice(4));
    }

    async function waitApproval(file) {
      await approvals.waitFor({ timeout: 30000 });
      const card = approvals.locator(".agent-approval").last();
      await card.waitFor({ timeout: 10000 });
      const text = await card.innerText();
      assert.match(text, /write_file/, "确认卡片应显示工具名");
      assert.ok(text.includes(file), `确认卡片应显示 ${file}：${text}`);
      return text.replace(/\s+/g, " ").trim();
    }

    async function answer(question, body) {
      const article = page
        .locator('article[data-author="assistant"]')
        .filter({ hasText: body })
        .last();
      await article.waitFor({ timeout: 30000 });
      const data = await history();
      const message = data.messages.find((m) => m.id === question);
      assert.equal(message.status, "完成", "问题应收尾为完成");
      const reply = data.messages.find((m) => m.reply_to === question);
      assert.equal(reply.body, body, "时间线应保存最终答复");
      return reply.id;
    }

    // 批准：确认卡片出现前不落盘，允许一次后只写一次。
    {
      const file = path.join(work, "笔记.md");
      const question = await ask("把结论写到 笔记.md");
      const card = await waitApproval("笔记.md");
      await assert.rejects(fs.stat(file), "确认前不应写入文件");
      await approvals.getByRole("button", { name: "允许一次" }).last().click();
      await approvals.waitFor({ state: "detached", timeout: 30000 });
      const reply = await answer(question, "已写入。");
      assert.equal(await fs.readFile(file, "utf8"), "结论");
      const data = await history();
      assert.deepEqual(data.approvals, [], "处理后不应残留待确认操作");
      report.scenarios.push({ kind: "approve", question, reply, card, file });
    }

    // 拒绝：文件保持不存在，运行继续给出最终答复。
    {
      const file = path.join(work, "拒绝.md");
      const question = await ask("把结论写到 拒绝.md");
      const card = await waitApproval("拒绝.md");
      await approvals.getByRole("button", { name: "拒绝" }).last().click();
      await approvals.waitFor({ state: "detached", timeout: 30000 });
      const reply = await answer(question, "已拒绝写入。");
      await assert.rejects(fs.stat(file), "拒绝后不应写入文件");
      report.scenarios.push({ kind: "reject", question, reply, card });
    }

    // 取消：待确认期间点取消，问题标记已取消，审批与文件副作用都不保留。
    {
      const file = path.join(work, "取消.md");
      const question = await ask("把结论写到 取消.md");
      const card = await waitApproval("取消.md");
      await activity.waitFor({ timeout: 15000 });
      const steps = await activity.locator("ol > li").count();
      assert.ok(steps >= 1, "取消前应能看到执行过程");
      await activity.getByRole("button", { name: "取消执行" }).click();
      await approvals.waitFor({ state: "detached", timeout: 30000 });
      await page.waitForFunction(
        async (id) => {
          const request = {
            version: 1,
            kind: "request",
            id: crypto.randomUUID(),
            method: "timeline",
            params: {},
          };
          const data = (
            await window.__TAURI_INTERNALS__.invoke("core_request", { request })
          ).result;
          return data.messages.find((m) => m.id === id)?.status === "已取消";
        },
        question,
        { timeout: 30000 },
      );
      const data = await history();
      assert.deepEqual(data.approvals, [], "取消后不应残留待确认操作");
      await assert.rejects(fs.stat(file), "取消后不应写入文件");
      report.scenarios.push({ kind: "cancel", question, card, steps });
    }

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
