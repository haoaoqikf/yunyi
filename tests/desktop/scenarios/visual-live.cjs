const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const cases = [
  ["pythagoras", "给我用形象的表达讲解一下，证明一下勾股定理。"],
  ["lever", "不用长段文字，直接在对话里用一幅可操作的图解释杠杆为什么能省力：把支点、两边力臂和负载画出来，滑动一个参数能看到力臂和所需的力怎样一起变化。"],
];

async function visualLive(page, { evidence, timeout, report }) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息" });
  const failures = [];
  for (const [id, prompt] of cases) {
    if (process.env.YUNYI_VISUAL_CASE && process.env.YUNYI_VISUAL_CASE !== id) continue;
    try {
      console.log("START", id);
      const previous = page.locator("article[data-author=assistant] .visual-reply");
      const index = await previous.count();
      await editor.fill(prompt);
      await editor.press("Enter");
      const visual = previous.nth(index);
      const question = page.locator("article[data-author=user]").filter({
        has: page.getByText(prompt, {exact: true}),
      });
      await question.waitFor();
      const failed = question.getByRole("button", { name: "重试", exact: true });
      const outcome = await Promise.race([
        visual.waitFor({ timeout }).then(() => "visual"),
        failed.waitFor({ timeout }).then(() => "failed"),
      ]);
      if (outcome === "failed") {
        const error = await failed.locator("..").innerText();
        // 输出应用的预定义错误类别，不记录提供方原始正文。
        const status = /HTTP (\d{3})/.exec(error)?.[1];
        const known = ["供应商拒绝认证", "等待模型回答超时", "无法连接供应商", "模型没有完整生成网页参数",
          "本地执行失败", "上下文容量不足", "工具参数被截断", "达到单次输出上限",
          "供应商未返回文字", "供应商返回无法处理的响应", "内容过滤中断", "没有返回结果"].find((entry) => error.includes(entry));
        throw new Error(`模型请求失败：${known ?? (status ? "HTTP " + status : "应用未知错误")}`);
      }
      const iframe = visual.locator("iframe");
      await iframe.waitFor();
      assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
      const frame = visual.frameLocator("iframe");
      const artwork = frame.locator("svg, canvas").first();
      await artwork.waitFor();
      const slider = frame.getByRole("slider").first();
      await slider.waitFor({timeout: 16000});
      const handle = await slider.elementHandle();
      await (await handle.ownerFrame()).waitForFunction(
        (el) => el.getBoundingClientRect().bottom <= window.innerHeight && window.scrollY === 0,
        handle, { timeout: 3000 },
      );
      const art = await artwork.boundingBox();
      const control = await slider.boundingBox();
      const host = await iframe.boundingBox();
      assert(art.width >= 150 && art.height >= 90, `${id} 主图面积不足`);
      assert(art.y >= host.y - 1 && art.y + art.height <= host.y + host.height + 1
        && control.y >= host.y - 1 && control.y + control.height <= host.y + host.height + 1, `${id} 主图和操作未同时进入演示首屏`);
      const before = await slider.inputValue();
      const beforeGraphic = await artwork.screenshot();
      await slider.press("ArrowRight");
      if (before === await slider.inputValue()) await slider.press("ArrowLeft");
      assert.notEqual(await slider.inputValue(), before, `${id} 无法操作滑杆`);
      assert(!beforeGraphic.equals(await artwork.screenshot()), `${id} 操作后主图没有变化`);
      const reply = visual.locator("xpath=ancestor::article");
      assert.equal(await reply.locator(".visual-notes[open]").count(), 0);
      if (evidence) {
        fs.mkdirSync(evidence, {recursive: true});
        await visual.screenshot({path: path.join(evidence, id + ".png")});
      }
      console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "内嵌主图、首屏控件、键盘操作改变图形，说明默认收起");
    } catch (error) {
      failures.push(id);
      report();
      // 只输出断言摘要，不把模型网页、运行环境或凭据写入日志。
      console.error("FAIL", id, error.name, String(error.message).split("\n")[0].slice(0, 160));
    }
  }
  assert.deepEqual(failures, [], "真实视觉验收失败");
}

module.exports = { visualLive };
