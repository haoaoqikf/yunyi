// 对已启用本机 WebView2 调试端口的云仪窗口发送一条演示提问，核对事件与实际 DOM。
// 调用方式见 docs/V1-VERIFICATION.md，需要 playwright-core。
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { chromium } = require("playwright-core");

const prompt =
  "流式演示：接着我们前面的 RC 充电实验，沿用原来的电源、电阻和电容。先用两句话解释时间常数，再用四行表格比较 0、1、2、3 倍时间常数时的电容电压和电流，最后给三个可以逐项展开的测量步骤。数值带单位。";

async function main() {
  const [port, output] = process.argv.slice(2);
  assert.ok(
    /^\d+$/.test(port) && output,
    "用法：node tests/desktop/scenarios/verify-stream-desktop.cjs <本机端口> <报告文件>",
  );
  const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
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
    const before = await history();
    const last = before.messages.at(-1)?.id ?? 0;
    const classroom = before.messages.filter((m) => m.detail.classroom).length;
    assert.ok(classroom > 0, "窗口应能看到已恢复的课堂");
    await page.getByText("课堂演练", { exact: true }).first().waitFor();
    assert.equal(
      await page.getByText("课堂演练", { exact: true }).count(),
      classroom,
    );
    await page.evaluate(async (lastId) => {
      const telemetry = (window.__streamTest = {
        frames: [],
        visible: [],
        leaked: false,
      });
      const ipc = window.__TAURI_INTERNALS__;
      await ipc.invoke("plugin:event|listen", {
        event: "core-event",
        target: { kind: "Any" },
        handler: ipc.transformCallback((event) => {
          if (event.payload.name !== "chat.stream") return;
          const { body, components, seq } = event.payload.data;
          telemetry.frames.push({
            ms: performance.now(),
            seq,
            chars: body.length,
            cards: components.map((c) => [
              c.type,
              (c.rows ?? c.items ?? c.points)?.length ?? 1,
            ]),
          });
        }),
      });
      const thread = document.querySelector(".thread");
      let previous;
      new MutationObserver(() => {
        const article = thread.querySelector(
          'article[data-author="assistant"]:last-of-type',
        );
        if (!article) return;
        const pending = article.id.startsWith("reply-in-progress-");
        if (!pending && Number(article.id.slice(4)) <= lastId) return;
        const body = article.querySelector(".body")?.textContent ?? "";
        if (/"(?:body|components|memory_sources)"\s*:|```json/.test(body))
          telemetry.leaked = true;
        const state = {
          pending,
          chars: body.length,
          rows: article.querySelectorAll("tbody tr").length,
          steps: article.querySelectorAll("ol.steps > li").length,
        };
        const signature = JSON.stringify(state);
        if (signature !== previous)
          telemetry.visible.push({ ...state, ms: performance.now() });
        previous = signature;
      }).observe(thread, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["id"],
      });
    }, last);
    const editor = page.getByRole("textbox", { name: "消息" });
    assert.equal(await editor.inputValue(), "", "窗口已有草稿，请保留原稿");
    await editor.fill(prompt);
    await editor.press("Enter");
    const user = page
      .locator('article[data-author="user"]')
      .filter({ has: page.getByText(prompt, { exact: true }) })
      .last();
    await user.waitFor();
    const question = Number((await user.getAttribute("id")).slice(4));
    // 遇到可恢复的供应商错误时，只重试已显示的同一个问题。
    let answer,
      attempts = 0;
    while (attempts < 2) {
      attempts++;
      await page.waitForFunction(
        (q) => {
          const nodes = [
            ...document.querySelectorAll('article[data-author="assistant"]'),
          ];
          return (
            nodes.some((m) => Number(m.id.slice(4)) > q) ||
            [
              ...(document
                .getElementById("msg-" + q)
                ?.querySelectorAll("button") ?? []),
            ].some((b) => b.textContent === "重试")
          );
        },
        question,
        { timeout: 250000 },
      );
      answer = (await history()).messages.find((m) => m.reply_to === question);
      if (answer) break;
      if (attempts < 2)
        await user.getByRole("button", { name: "重试" }).click();
    }
    const parts = answer?.detail.components ?? [];
    const rows = parts.find((c) => c.type === "comparison")?.rows.length ?? 0;
    const steps = parts.find((c) => c.type === "steps")?.items.length ?? 0;
    const saveReport = async () => {
      const data = await page.evaluate(() => window.__streamTest);
      await fs.writeFile(
        output,
        JSON.stringify(
          {
            classroom,
            question,
            answer: answer?.id,
            attempts,
            rows,
            steps,
            ...data,
          },
          null,
          2,
        ),
        "utf8",
      );
      return data;
    };
    await saveReport();
    assert.ok(answer, "供应商未完成本条回答");
    assert.ok(
      rows >= 4 && steps >= 3,
      "实际答复应包含所要求的比较表和测量步骤",
    );
    await page.waitForFunction(
      ({ id, chars, rows, steps }) => {
        const a = document.getElementById("msg-" + id);
        return (
          a?.querySelector(".body")?.textContent.length === chars &&
          a.querySelectorAll("tbody tr").length === rows &&
          a.querySelectorAll("ol.steps > li").length === steps
        );
      },
      { id: answer.id, chars: answer.body.length, rows, steps },
      { timeout: 15000 },
    );
    const data = await saveReport();
    assert.equal(data.leaked, false);
    assert.ok(
      data.frames.some((f) => f.chars > 0 && f.chars < answer.body.length),
      "上游应在正文完成前返回文字",
    );
    assert.ok(
      data.visible.filter(
        (f) => f.pending && f.chars > 0 && f.chars < answer.body.length,
      ).length >= 2,
      "应能看到逐字出现的文字",
    );
    assert.ok(
      data.visible.some((f) => f.pending && f.rows > 0 && f.rows < rows),
      "生成结束前应能看到部分表格行",
    );
    assert.ok(
      data.visible.some((f) => f.pending && f.steps > 0 && f.steps < steps),
      "生成结束前应能看到部分步骤",
    );
    const rendered = page.locator("#msg-" + answer.id);
    const header = rendered.getByRole("columnheader").first();
    await header.getByRole("button").click();
    assert.equal(await header.getAttribute("aria-sort"), "ascending");
    await header.getByRole("button").click();
    assert.equal(await header.getAttribute("aria-sort"), "descending");
    const step = rendered.locator("ol.steps details").first();
    await step.locator("summary").click();
    assert.equal(await step.evaluate((node) => node.open), true);
    await step.locator("summary").click();
    console.log(
      JSON.stringify({
        question,
        answer: answer.id,
        frames: data.frames.length,
        visibleStates: data.visible.length,
        rows,
        steps,
        attempts,
      }),
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
