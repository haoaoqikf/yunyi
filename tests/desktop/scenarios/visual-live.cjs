const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function graphicChanges(plot, before) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (!before.equals(await plot.screenshot())) return true;
    await delay(150);
  }
  return false;
}

const cases = [
  ["web-card", "做一个完整网页作为作品集。要有顶部导航、项目展示和自我介绍。请实际生成保存为 HTML，只给我打开链接，不要在对话里内嵌。"],
  ["short-chat", "请用一句完整的话回答：你好，欢迎来到云仪。不要调用工具。"],
  ["mixed-panel", "用一段中文、一张折线图和一个能联动读数的滑杆，讲解定速运动。先说明距离等于速度乘以时间；用一张云仪内置的声明式面板（不要调用网页工具）展示时间、速度和距离。要求可以拖动速度，并改变面板的距离指标读数和图上的轨迹。最后在面板脚注加一条口径说明，使用秒和米。"],
  ["native-flow", "给第一次用云仪的人讲清楚这套文件保存规则：用户指定目录时优先用它；没指定时如果当前任务有项目目录就保存到项目内；没有项目目录就放到默认输出目录。最后解释这不会改变下一个任务的默认目录。"],
  ["native-trend", "请帮我看这组每月账户结余，2025 年 1 月 20 元、2 月 35 元、3 月 27 元、4 月 51 元、5 月 49 元。先说总体变化，解释两次回落，并在最后标明统计口径是月末余额。"],
  ["native-funnel", "用一张漏斗图说明这个月的实际转化：1000 人访问，260 人注册，80 人试用，50 人付费。先说哪个阶段流失最多，图后补一句总转化率。"],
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
      const currentReply = question.locator(`xpath=following-sibling::article[1][@data-author='assistant' and starts-with(@id,'msg-')]`);
      async function finalReply() {
        const result = await Promise.race([
          currentReply.waitFor({ timeout }).then(() => "ready"),
          failed.waitFor({ timeout }).then(() => "failed"),
        ]);
        assert.equal(result, "ready", "应用将模型回答标记为失败，可在原问题立即重试");
        return currentReply;
      }
      if (id === "web-card") {
        const reply = await finalReply();
        assert.equal(await failed.count(), 0);
        const fullWeb = reply.locator("button.resource-chip").first();
        await fullWeb.waitFor();
        assert.equal(await reply.locator("iframe").count(), 0, "完整站点点击前不能运行内嵌页面");
        const preview = page.locator("aside.resource-panel");
        assert.equal(await preview.count(), 0, "不能自动打开右栏");
        await fullWeb.click();
        const iframe = preview.locator("iframe");
        await iframe.waitFor();
        assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
        const frame = preview.frameLocator("iframe");
        await frame.locator("body").waitFor();
        assert((await frame.locator("body").innerText()).trim().length > 15, "完整网页没有正文");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await preview.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, "完整网页只在点击后进入沙箱预览");
        continue;
      }
      if (id === "short-chat" || id === "mixed-panel") {
        // 真实模型验收形态；流的精确先后和保持控件状态由可控节奏的浏览器回归验证。
        const reply = await finalReply();
        assert.equal(await failed.count(), 0);
        const text = reply.locator(".body").first();
        await text.waitFor();
        assert((await text.innerText()).trim().length > 3, "缺少回答正文");
        if (id === "mixed-panel") {
          const panel = reply.locator(".panel").first();
          const slider = panel.getByRole("slider").first();
          const plot = panel.locator("canvas").first();
          await panel.waitFor({timeout: 6000}).catch(() => {
            throw new Error("最终回答缺少结构化面板");
          });
          await plot.waitFor({timeout: 6000}).catch(() => {
            throw new Error("面板缺少可绘制的图");
          });
          await slider.waitFor({timeout: 6000}).catch(() => {
            throw new Error("面板缺少可操作的滑杆");
          });
          const metric = panel.locator(".panel-metric-value").first();
          const beforeMetric = await metric.innerText();
          const priorValue = await slider.inputValue();
          const priorPlot = await plot.screenshot();
          await slider.press("ArrowRight");
          if (priorValue === await slider.inputValue()) await slider.press("ArrowLeft");
          assert.notEqual(await slider.inputValue(), priorValue, "无法在原回复使用滑杆");
          assert(await graphicChanges(plot, priorPlot), "调速没有改变图形");
          assert.notEqual(await metric.innerText(), beforeMetric, "调速没有改变距离读数");
          const notes = panel.locator("details.panel-note");
          await notes.waitFor();
          assert.equal(await notes.getAttribute("open"), null);
          assert.equal(await reply.locator(".visual-reply").count(), 0, "应使用内置面板而非网页");
          if (evidence) {
            fs.mkdirSync(evidence, {recursive: true});
            await reply.screenshot({path: path.join(evidence, id + ".png")});
          }
        }
        if (id === "short-chat") assert.equal(await reply.locator(".panel,.visual-reply").count(), 0);
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id,
          id === "mixed-panel" ? "同条回复有正文、图和有效联动的滑杆" : "普通问答返回正文");
        continue;
      }
      if (["native-flow", "native-trend", "native-funnel"].includes(id)) {
        const reply = await finalReply();
        const visualBlock = reply.locator(id === "native-flow" ? "section.panel .panel-diagram" : "section.panel .panel-chart").first();
        await visualBlock.waitFor({timeout: 7000});
        assert.equal(await reply.locator("iframe").count(), 0);
        if (id === "native-flow") {
          const svg = visualBlock.locator("svg");
          assert(await svg.locator("[data-diagram-edge]").count() >= 4, "目录的分支未完整表达");
          const readable = visualBlock.locator("details");
          await readable.locator("summary").click();
          assert.match(await readable.innerText(), /默认.*目录/);
        } else {
          await visualBlock.locator("canvas").waitFor();
          const funnel = id === "native-funnel";
          assert.match(await visualBlock.getByRole("img").getAttribute("aria-label"), funnel ? /漏斗图/ : /折线图/);
          await visualBlock.locator("summary").click();
          const table = visualBlock.getByRole("table");
          const rows = await table.getByRole("row").allTextContents();
          const expected = funnel ? ["1000", "260", "80", "50"] : ["20", "35", "27", "51", "49"];
          assert.equal(rows.length, expected.length + 1);
          for (const [index, value] of expected.entries()) {
            const values = (await table.getByRole("row").nth(index + 1).getByRole("cell").last().innerText()).trim();
            assert.equal(values.replaceAll(",", ""), value);
          }
        }
        const order = await reply.locator(".body, section.panel").evaluateAll((items) =>
          items.map((item) => item.matches(".panel") ? "panel" : "text"));
        assert(order.indexOf("panel") > 0 && order.lastIndexOf("text") > order.indexOf("panel"), "图没有插在说明文字之间");
        if (evidence) {
          fs.mkdirSync(evidence, {recursive: true});
          await reply.screenshot({path: path.join(evidence, id + ".png")});
        }
        console.log("PASS OpenCode Go / deepseek-v4.1-flash:", id, id === "native-funnel" ? "按要求插入漏斗图，明细与输入一致" : "未提示画图，模型在正文之间主动插入有效内置图");
        continue;
      }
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
      assert(await graphicChanges(artwork, beforeGraphic), `${id} 操作后主图没有变化`);
      const changed = await slider.inputValue();
      await page.locator("article[data-author=assistant][id^='msg-']").filter({ has: page.locator(".visual-reply") })
        .waitFor({ timeout });
      assert.equal(await slider.inputValue(), changed, "回复完成时重挂了网页控件");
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
