/** Actual UI -> configured real model -> public tools -> verified evidence -> UI. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

async function discoveryLive(page, { request, state, evidence, indicatorOnly }) {
  const panel = page.getByRole("complementary", { name: "发现", exact: true });
  const input = page.getByRole("textbox", { name: "消息" });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const prompt = indicatorOnly
    ? "前台不联网，只回答一句现价美元 GDP 的定义。另请让「发现」在后台核对一条公开事实：我还没查到世界银行 2022 年中国 GDP 总量（现价美元）的未舍入官方原始数值。有一条确实从官方 API 读取的完整观测就作为新发现显示，不需要其他国家、口径或新闻，不登记提醒。"
    : "现在这条回答只用一句话解释什么是现价美元 GDP。我正在长期研究中美 2005 到 2024 年的 GDP 对比，卡在指标口径和原始数据来源。这个卡点请让「发现」在后台主动找世界银行或其他可信公开资料，核实了再显示，不登记提醒或定时任务。";
  await input.fill(prompt);
  const submitted = Date.now();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  console.log("DISCOVERY_LIVE submitted");
  const deadline = Date.now() + 240000;
  let item;
  let observed = {};
  while (Date.now() < deadline) {
    observed = state();
    assert(!["failed", "blocked"].includes(observed.status),
      "真实探索未通过：" + JSON.stringify(observed));
    if (observed.status === "evidence") {
      const packet = await request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
      item = packet.result?.discovery?.items.find(candidate => candidate.kind === "change" &&
        candidate.evidence && observed.verified?.some(source =>
          source.url === candidate.source?.url && (source.evidence_kind === "official-data"
            ? source.evidence === candidate.evidence : source.evidence.includes(candidate.evidence))));
      if (item) break;
    }
    await delay(1400);
  }
  assert(item, "真实链路没有交付可验证的发现：" + JSON.stringify({status:observed.status, reason:observed.reason}));
  if (indicatorOnly) assert.match(item.evidence, /CHN 2022: 18316765021690/,
    "直接取证必须核对世界银行观测原数");
  console.log("DISCOVERY_LIVE verified_ms=" + (Date.now() - submitted));
  await panel.waitFor({ timeout: 10000 });
  const notice = page.getByRole("region", { name: "新发现", exact: true });
  await notice.getByText(item.title, { exact: true }).waitFor({ timeout: 9000 });
  assert.equal(await page.getByRole("dialog").count(), 0, "真实发现浮卡不抢占确认层");
  await notice.getByRole("button", {name: /^查看 \d+ 条发现$/}).click();
  const review = page.getByRole("region", { name: "发现列表", exact: true });
  await review.getByRole("button", { name: `查看发现：${item.title}`, exact: true }).click();
  const detail = page.getByRole("region", { name: "发现详情", exact: true });
  await detail.getByText(item.evidence, { exact: true }).waitFor();
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, "discovery-live-wide.png") });
  }
  await page.setViewportSize({ width: 800, height: 850 });
  await detail.getByText(item.evidence, { exact: true }).waitFor();
  if (evidence) await page.screenshot({ path: path.join(evidence, "discovery-live-narrow.png") });
  await detail.getByRole("button", { name: /^查看来源/ }).click();
  await page.waitForFunction(url => window.__nativePreviewOps.some(op => op.action === "open" && op.url === url),
    item.source.url);
  console.log("PASS 真实 DeepSeek、公开来源、核验后浮卡、宽窄窗口详情与打开来源的宿主调用");
}
module.exports = { discoveryLive };
