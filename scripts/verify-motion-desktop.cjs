// 通过真实 WebView2 的发送框验收，不注入答复或替换核心/模型。
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");
const question = "用高中物理给我讲匀加速直线运动。小车从静止出发，加速度为 2 m/s²，观察 4 s。请在这条回复里画出小车，让我拖动时间看它的位置和速度，还能把加速度加倍作比较。";
const followup = "回到刚才小车实验的原题，而不是界面临时加倍的设置。请回忆原题参数并计算2秒时的位移和速度。只按这个格式用一行回答，不用新组件：初速度=…m/s；加速度=…m/s²；时长=…s；2s时位移=…m；速度=…m/s。";

async function history(page) {
  return page.evaluate(async () => {
    const request = { version: 1, kind: "request", id: crypto.randomUUID(), method: "timeline", params: {} };
    const response = await window.__TAURI_INTERNALS__.invoke("core_request", { request });
    if (response.error) throw new Error(response.error);
    return response.result;
  });
}
async function send(page, text) {
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  assert.equal(await editor.inputValue(), "", "保留已有草稿");
  await editor.fill(text);
  await editor.press("Enter");
  const user = page.locator('article[data-author="user"]').filter({ has: page.getByText(text, { exact: true }) }).last();
  await user.waitFor();
  const questionId = Number((await user.getAttribute("id")).slice(4));
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.waitForFunction(q => {
      const articles = [...document.querySelectorAll('article[data-author="assistant"][id^="msg-"]')];
      const buttons = [...(document.getElementById("msg-" + q)?.querySelectorAll("button") ?? [])];
      return articles.some(a => Number(a.id.slice(4)) > q) || buttons.some(b => b.textContent === "重试" && !b.disabled);
    }, questionId, { timeout: 250000 });
    const answer = (await history(page)).messages.find(m => m.reply_to === questionId);
    if (answer) {
      await page.waitForFunction(({ id, body }) => document.querySelector(`#msg-${id} .body`)?.textContent === body,
        { id: answer.id, body: answer.body }, { timeout: 30000 });
      return { question: questionId, answer, attempts: attempt };
    }
    if (attempt < 2) await user.getByRole("button", { name: "重试", exact: true }).click();
  }
  throw new Error("模型两次尝试均未完成，请查看隔离课堂中的错误。");
}
function readout(card, x, v) {
  return card.getByLabel("运动读数").innerText().then(text => {
    assert.equal(text.replace(/\s+/g, " ").trim(), `位移 ${x} m 速度 ${v} m/s`);
  });
}
async function main() {
  const [port, mode, evidence] = process.argv.slice(2);
  assert.ok(/^\d+$/.test(port) && ["baseline", "verify", "resume", "restored"].includes(mode) && evidence);
  const report = { mode, errors: [] };
  const output = path.join(evidence, mode + ".json");
  const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
  let page;
  try {
    page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(30000);
    page.on("pageerror", error => report.errors.push(error.message));
    await page.getByText("本地核心已连接", { exact: true }).waitFor();
    if (mode === "verify" || mode === "baseline") {
      assert.equal((await history(page)).messages.length, 0, "必须是空的隔离课堂");
      Object.assign(report, await send(page, question));
      if (mode === "baseline") {
        report.motionCards = await page.locator(".motion-card").count();
        assert.equal(report.motionCards, 0, "基线不应具备新运动组件");
        assert.deepEqual(report.errors, []);
        report.passed = true;
        return;
      }
    } else {
      const prior = JSON.parse(await fs.readFile(path.join(evidence, "verify.json"), "utf8"));
      report.question = prior.question;
      report.answer = (await history(page)).messages.find(m => m.id === prior.answer.id);
      assert.deepEqual(report.answer, prior.answer, "重启后保留原始回复和参数");
    }
    const motion = report.answer.detail.components?.find(p => p.type === "linear_motion" && p.initial_velocity === 0 && p.acceleration === 2 && p.duration === 4);
    assert.ok(motion, "真实模型应按原题生成小车实验");
    const message = page.locator("#msg-" + report.answer.id);
    const card = message.getByRole("region", { name: motion.title, exact: true });
    const slider = card.getByRole("slider", { name: "观察时间", exact: true });
    await slider.waitFor();
    assert.equal(await card.getByLabel("加速度倍率").inputValue(), "1");
    await readout(card, 0, 0);
    if (mode === "verify" || mode === "resume") {
      await slider.press("Home");
      for (let i = 0; i < 50; i++) await slider.press("ArrowRight");
      await readout(card, 4, 4);
      // 同时验证真实鼠标拖动，而不通过脚本直接修改 DOM 值。
      await page.bringToFront();
      await slider.scrollIntoViewIfNeeded();
      await slider.hover();
      const box = await slider.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 10 });
      await page.mouse.up();
      assert.ok(Number(await card.getByRole("spinbutton").inputValue()) > 2);
      await card.getByRole("spinbutton").fill("2");
      await readout(card, 4, 4);
      const car = card.getByRole("img", { name: /小车位于/ });
      const before = await car.boundingBox();
      await card.screenshot({ path: path.join(evidence, "原加速度.png") });
      await card.getByLabel("加速度倍率").selectOption("2");
      await readout(card, 8, 8);
      assert.ok((await car.boundingBox()).x > before.x);
      await card.screenshot({ path: path.join(evidence, "加速度加倍.png") });
      await page.setViewportSize({ width: 620, height: 460 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await readout(card, 8, 8);
      report.results = { atTwoSeconds: [4, 4], doubled: [8, 8], pointerAndKeyboard: true, narrowViewport: true };
    } else {
      await slider.press("End");
      await readout(card, 16, 8);
      report.followup = await send(page, followup);
      const normalized = report.followup.answer.body.normalize("NFKC").replace(/[\s*`$]/g, "");
      for (const expected of [/初速度[=:]0(?:\.0+)?m\/s/, /加速度[=:]2(?:\.0+)?m\/s(?:2|\^2)/,
        /时长[=:]4(?:\.0+)?s/, /位移[=:]4(?:\.0+)?m/, /[；;]速度[=:]4(?:\.0+)?m\/s/]) {
        assert.match(normalized, expected, "追问应找回原题，而非临时倍率");
      }
      report.results = { restoredEnd: [16, 8], originalParametersRecalled: true };
    }
    assert.deepEqual(report.errors, []);
    report.passed = true;
  } catch (error) {
    report.failure = error.message;
    await page?.screenshot({ path: path.join(evidence, mode + "-failure.png") }).catch(() => {});
    throw error;
  } finally {
    await fs.writeFile(output, JSON.stringify(report, null, 2), "utf8");
    console.log(output);
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
