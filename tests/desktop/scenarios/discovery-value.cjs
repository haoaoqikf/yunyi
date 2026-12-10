const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function discoveryValue(page, { data, events, request, restart }) {
  const panel = page.getByRole("complementary", { name: "发现", exact: true });
  const box = page.getByRole("textbox", { name: "消息" });
  const baseline = "Chromium CSS compatibility release";
  const explored = "Keeping state after the inspector closes";
  const entry = title => panel.getByRole("button", { name: `填入问题：${title}`, exact: true });
  async function send(text, reply) {
    await box.fill(text);
    await page.locator('button[aria-label="发送"]:enabled').waitFor();
    await box.press("Enter");
    await page.getByText(reply, { exact: true }).last().waitFor();
  }
  async function marker(label) {
    for (let i = 0; i < 180; i++) {
      if (fs.existsSync(path.join(data, `discovery-ranked-${label}`))) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw Error(`缺少真实 HTTP 判断请求：${label}`);
  }
  const count = () => fs.readdirSync(data).filter(s => s.startsWith("discovery-ranked-")).length;
  const read = () => request({ version: 1, kind: "request", id: randomUUID(), method: "timeline", params: {} });
  const mode = process.env.YUNYI_DISCOVERY_FIXTURE || "authorized";
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  if (mode === "consent") {
    const offer = page.getByRole("region", { name: "开启主动探索", exact: true });
    const pending = () => offer.getByRole("button", { name: "允许主动探索", exact: true });
    const modelLog = path.join(data, "consent-model-requests");
    const requests = () => fs.existsSync(modelLog) ? fs.readFileSync(modelLog, "utf8").trim().split("\n").length : 0;
    await send("我正在做 CSS 侧栏，怎么恢复任务？", "收到，先核对界面恢复。");
    await pending().waitFor();
    assert.match(await offer.innerText(), /本机假供应商.*任务摘要|任务摘要.*本机假供应商/);
    assert.equal(count(), 0);
    assert.equal(await page.getByText("1 项等待你的确认", { exact: true }).count(), 0);
    await offer.getByRole("button", { name: "暂不开启", exact: true }).click();
    await offer.getByText("未开启主动探索，本地发现照常运行。", { exact: true }).waitFor();
    await restart();
    await send("设定发现任务：CSS 侧栏恢复任务", "已设定发现任务：CSS 侧栏恢复任务。");
    assert.equal(await pending().count(), 0);
    assert.equal(count(), 0);
    assert.equal(fs.existsSync(modelLog), false, "未确认不得发出后台摘要请求");
    await send("开启主动探索", "可以在这里授权云仪用当前模型主动寻找公开资料。");
    await pending().click();
    await marker("first"); // 现有任务直接评估，不必再提交任务。
    await entry(explored).waitFor();
    await restart();
    await entry(explored).waitFor();
    await send("开启主动探索", "主动探索已开启，会按需寻找公开资料。");
    for (let i = 0; i < 160 && requests() < 2; i++) await page.waitForTimeout(50);
    assert.equal(requests(), 2, "重启后原有授权仍允许评估");
    assert.equal(await pending().count(), 0);
    await send("关闭主动探索", "已关闭主动探索。云仪不会再为「发现」向模型发送任务摘要，本地发现照常运行。");
    await entry(explored).waitFor();
    await send("设定发现任务：CSS 侧栏复核另一个任务", "已设定发现任务：CSS 侧栏复核另一个任务。");
    await restart();
    await entry(explored).waitFor();
    assert.equal(await pending().count(), 0);
    assert.equal(count(), 1);
    await page.waitForTimeout(1300); // 给后台工作器一次调度机会。
    assert.equal(requests(), 2, "撤回后没有新后台模型请求");
    assert.ok(!events.some(e => e.name === "reminder"));
    console.log("PASS 主动探索：首次提示不打断、拒绝、重启、开启已有任务、撤回与卡片保留");
    return;
  }
  if (mode === "lifecycle") {
    page.setDefaultTimeout(10000);
    const scans = () => {
      const file = path.join(data, "discovery-scans");
      return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").length : 0;
    };
    const advance = seconds => {
      const target = path.join(data, "discovery-clock");
      fs.writeFileSync(target + ".tmp", String(seconds));
      fs.renameSync(target + ".tmp", target);
    };
    const waitScan = async n => {
      for (let i = 0; i < 100; i++) {
        if (scans() >= n) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.fail("兜底到期未采集");
    };
    const blank = () => panel.waitFor({ state: "detached" });
    const ignore = name => panel.getByRole("button", { name: `忽略：${name}`, exact: true }).click();
    const all = () => panel.getByRole("button", { name: "全部忽略", exact: true }).click();

    await page.getByText("本地核心已连接", { exact: true }).waitFor();
    await blank();
    advance(7100);
    await restart();
    await page.waitForTimeout(2400);
    assert.equal(scans(), 0, "未满两小时且没有主题，不得提前强制采集");
    advance(7250);
    await waitScan(1);
    assert.deepEqual((await read()).result.discovery.items, [], "到期但没有合适内容仍为空");
    await blank();
    await page.waitForTimeout(2400);
    assert.equal(scans(), 1, "空结果不得连续采集");
    console.log("PASS 到期即主动刷新，空结果保持安静");

    fs.writeFileSync(path.join(data, "discovery-stage"), "1");
    await send("我在看 CSS 和 WebView。", "已收到，继续处理。");
    advance(14600);
    await waitScan(2);
    const a = "CSS scrolling fix lands", b = "CSS keyboard focus restored";
    await entry(a).waitFor();
    await entry(b).waitFor();
    await entry(a).click();
    assert.match(await box.inputValue(), /css-scroll/);
    await box.clear();
    await ignore(a);
    await entry(a).waitFor({ state: "detached" });
    await entry(b).waitFor();
    await send("换个话题，我正在研究 Dagre 和 DiagramLab 的工作流。", "已收到，继续处理。");
    advance(14600 + 10 * 86400);
    await restart();
    await entry(b).waitFor();
    assert.deepEqual((await read()).result.discovery.items.map(i => i.title), [b],
      "跨话题、来源过期和重启保留原卡，点击不算忽略");
    await all();
    await blank();

    const beforeResume = scans();
    await restart(() => advance(14600 + 10 * 86400 + 7300));
    await waitScan(beforeResume + 1);
    await blank();
    assert.deepEqual((await read()).result.discovery.items, [], "离线错过到期后补查，但旧卡不复活");
    assert.equal(fs.existsSync(path.join(data, "unexpected-discovery-model-call")), false);
    assert.ok(!events.some(e => e.name === "reminder"));
    console.log("PASS 无任务用近期兴趣、部分忽略、切题、长期保留、重启与全部清空");
    return;
  }
  if (mode !== "authorized") {
    const heading = "CSS scrolling fix lands";
    const later = "CSS focus restoration update";
    await send("查看当前授权", "当前执行授权");
    const trust = page.getByRole("region", { name: "当前执行授权", exact: true }).last();
    await trust.getByText(mode === "fresh" ? "未授权" : "已全局授权", { exact: true }).waitFor();
    assert.equal(await trust.getByText("发现推荐", { exact: true }).count(), 0);
    assert.equal(await panel.count(), 0);
    const context = "我正在用 CSS 和 WebView 修复侧栏滚动。";
    await send(context, "已收到，继续处理。");
    await entry(heading).waitFor();
    assert.equal(await entry("CSS compatibility release").count(), 0, "一个技术词不应出推荐");
    assert.equal(await entry("A supermarket opening report").count(), 0);
    await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    await restart();
    await page.getByText("本地核心已连接", { exact: true }).waitFor();
    assert.deepEqual((await read()).result.discovery.items.filter(x => x.kind === "change"), []);
    fs.writeFileSync(path.join(data, "new-public-candidate"), "");
    await restart();
    await entry(later).waitFor();
    assert.equal(await entry(heading).count(), 0, "忽略不因重启复现");
    await send("换个话题，我正在研究海水淡化的维护成本。", "已收到，继续处理。");
    await entry(later).waitFor();
    await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    assert.equal(await entry(later).count(), 0, "新任务没有匹配项就不展示");
    assert.equal(fs.existsSync(path.join(data, "unexpected-discovery-model-call")), false);
    assert.ok(!events.some(e => e.name === "reminder"), "发现不主动发通知");
    console.log("PASS 发现自动运行，无独立授权、静默、去噪、忽略持久化、新材料可补充及换任务：" + mode);
    return;
  }
  await send("查看当前授权", "当前执行授权");
  const trust = page.getByRole("region", { name: "当前执行授权", exact: true }).last();
  await trust.getByText("已全局授权", { exact: true }).waitFor();
  assert.equal(await trust.getByText("发现推荐", { exact: true }).count(), 0);
  await send("我正在做 CSS 侧栏，怎么恢复任务？ https://private.test/fixture-private-phrase",
    "收到，先核对界面恢复。");
  await marker("first");
  await entry(explored).waitFor();
  assert.equal(await entry(baseline).count(), 0, "只有关键词重合的发布不应抢占位置");
  assert.match(await panel.innerText(), /用复盘里的回归用例核对侧栏关闭后任务状态/);
  await entry(explored).click();
  assert.match(await box.inputValue(), /^请核实.*https:\/\/(?:example|other)\.test\/state$/);
  await box.clear();
  await page.reload();
  await entry(explored).waitFor();
  await send("清除发现目标", "已清除发现目标。");
  await entry(explored).waitFor(); // 无目标文本变化，复用同一判断。
  await read();
  assert.equal(count(), 1);
  await send("设定发现任务：CSS 复核旧任务", "已设定发现任务：CSS 复核旧任务。");
  await marker("late");
  await send("设定发现任务：CSS 新话题任务", "已设定发现任务：CSS 新话题任务。");
  await entry(explored).waitFor(); // 已展示的卡片不因切换任务而消失。
  fs.writeFileSync(path.join(data, "discovery-release"), "");
  await marker("new");
  await page.waitForTimeout(400);
  assert.equal(await entry(explored).count(), 1, "晚到结果不可替换保留中的卡片");
  assert.equal(await entry(baseline).count(), 0);
  await send("设定发现任务：CSS 核对故障边界", "已设定发现任务：CSS 核对故障边界。");
  await marker("fallback");
  await page.waitForTimeout(500);
  assert.equal(await entry(baseline).count(), 0, "无效证据不能显示，也不回退旧新闻");
  assert.equal(await entry(explored).count(), 1);
  await send("设定发现任务：CSS 模型服务不可用", "已设定发现任务：CSS 模型服务不可用。");
  await marker("offline");
  await page.waitForTimeout(500);
  assert.equal(await entry(baseline).count(), 0, "供应商失败也不回退旧新闻");
  assert.equal(await entry(explored).count(), 1);
  await send("早上好", "闲聊仍可正常回复。");
  assert.equal(count(), 5, "闲聊和刷新不应重发判断");
  await send("设定发现任务：CSS 恢复任务", "已设定发现任务：CSS 恢复任务。");
  await marker("returned");
  await entry(explored).waitFor();
  await panel.getByRole("button", { name: "全部忽略", exact: true }).click();
  await panel.waitFor({ state: "detached" });
  await restart();
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  assert.equal((await read()).result.discovery.items.length, 0, "忽略与候补同样跨重启生效");
  assert.ok(!events.some(e => e.name === "reminder"), "没有主动系统通知");
  console.log("PASS 目标驱动发现：仅复用已明确授权的摘要用途、切题、故障不推荐、忽略与重启");
}

module.exports = { discoveryValue };
