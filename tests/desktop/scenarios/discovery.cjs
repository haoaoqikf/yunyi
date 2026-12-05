const assert = require("node:assert/strict");
const fs = require("node:fs");
const {randomUUID} = require("node:crypto");
const path = require("node:path");

async function discovery(page, { calls, core, data, events }) {
  page.setDefaultTimeout(10000);
  const toggle = page.getByRole("button", {name: "值得看看", exact: true});
  const box = page.getByRole("textbox", {name: "消息"});
  const popover = page.getByRole("region", {name: "值得看看"});
  const send = async (text, reply) => {
    await box.fill(text);
    await box.press("Enter");
    await page.getByText(reply, {exact: true}).waitFor();
  };
  const command = async (method, params = {}) => {
    const response = await core.request({version: 1, kind: "request", id: randomUUID(), method, params});
    if (response.error) throw Error(response.error);
    return response.result;
  };
  const read = () => command("timeline");
  const wait = async (reader, until) => {
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      const result = await reader();
      if (until(result)) return result;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error("等候业务状态超时");
  };
  const title = "openui 有一项新进展";
  const nudges = () => events.filter(x => x.name === "reminder");
  const writes = () => calls.filter(x => x.method === "chat.send").length;

  await toggle.waitFor();
  await box.fill("已有草稿");
  await toggle.click();
  await popover.getByText("保留当前草稿。清空后可填入示例。").waitFor();
  await page.keyboard.press("Escape");
  await popover.waitFor({state: "hidden"});
  assert.equal(await box.inputValue(), "已有草稿");
  await box.clear();
  await toggle.click();
  await popover.getByRole("button", {name: "设个定时任务"}).click();
  assert.equal(await box.inputValue(), "每周五下午 6 点提醒我整理本周工作。");
  assert.equal(writes(), 0);
  await send("我在给云仪接入 OpenUI，怎么逐步显示流程图？", "云仪可以用 OpenUI 逐步显示流程图。");
  await page.locator(".discovery-glance").getByText("关注 OpenUI 的新进展", {exact:true}).click();
  assert.equal((await read()).discovery.watches.length, 0);
  await popover.getByRole("textbox", {name: /当前版本/}).fill("1.2.1");
  await popover.getByRole("checkbox", {name: /明确影响/}).check();
  await popover.getByRole("button", {name: "开始关注"}).click();
  const watched = await wait(read, r => r.discovery.watches[0]?.baseline === 1);
  const watcher = watched.discovery.watches[0].task;
  const state = () => command("background.get", {id: watcher});
  await popover.getByText("每天检查").waitFor();
  assert.equal(watched.discovery.update, null);
  assert.equal(nudges().length, 0);
  await page.keyboard.press("Escape");
  await popover.waitFor({state: "hidden"});

  const release = (tag, body, extra = {}) => ({
    draft: false, prerelease: false, tag_name: tag, name: `OpenUI ${tag}`, body,
    published_at: new Date().toISOString(), ...extra,
  });
  const rows = path.join(data, "releases.json");
  const run = async (next) => {
    const task = await state();
    fs.writeFileSync(rows, JSON.stringify(next));
    await command("background.action", {id: watcher, action: "run", revision: task.revision});
    return wait(state, a => a.runs[0]?.id !== task.runs[0]?.id && a.runs[0]?.state === "完成");
  };

  const irrelevant = release("v1.2.2", "Updated examples for an unrelated package.");
  const preview = release("v1.2.3-rc.1", "flowchart rendering", {prerelease: true});
  await run([irrelevant, preview]);
  assert.equal((await read()).discovery.update, null);
  assert.equal(nudges().length, 0);
  const relevant = release("@openuidev/react-lang@1.2.3", "Fixed flowchart streaming. Security note: does not affect 1.2.1.");
  await run([relevant, irrelevant, preview]);
  await page.locator(".discovery-glance").getByText(title, {exact:true}).waitFor();
  assert.equal(nudges().length, 0);
  assert.equal((await read()).discovery.update.url,
    "https://github.com/thesysdev/openui/releases/tag/%40openuidev/react-lang%401.2.3");
  assert.equal((await read()).messages.filter(m => m.detail?.background_task === watcher).length, 0);
  if (process.env.YUNYI_CHAT_LAYOUT_EVIDENCE) {
    fs.mkdirSync(process.env.YUNYI_CHAT_LAYOUT_EVIDENCE, {recursive:true});
    await page.locator(".discovery-glance").getByText(title, {exact:true}).click();
    await page.screenshot({path: path.join(process.env.YUNYI_CHAT_LAYOUT_EVIDENCE, "discovery-desktop.png")});
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({width: 420, height: 760});
  await page.locator(".discovery-glance").getByText(title, {exact:true}).click();
  const bounds = await popover.boundingBox();
  if (process.env.YUNYI_CHAT_LAYOUT_EVIDENCE) {
    fs.mkdirSync(process.env.YUNYI_CHAT_LAYOUT_EVIDENCE, {recursive:true});
    await page.screenshot({path: path.join(process.env.YUNYI_CHAT_LAYOUT_EVIDENCE, "discovery-narrow.png")});
  }
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 420 && bounds.y >= 0);
  const before = writes();
  await popover.getByRole("button", {name: "对照本项目"}).click();
  assert.match(await box.inputValue(), /thesysdev\/openui.*@openuidev\/react-lang@1\.2\.3/);
  assert.equal(writes(), before);

  await send("换个话题，聊聊周末安排", "好的，我们换个话题。");
  await page.locator(".discovery-glance").getByText(title, {exact:true}).waitFor({state: "hidden"});
  await send("回到云仪，继续看流程图", "继续讨论云仪的流程图。");
  await page.locator(".discovery-glance").getByText(title, {exact:true}).waitFor();
  await page.reload();
  await page.locator(".discovery-glance").getByText(title, {exact:true}).waitFor();

  const important = release("v1.2.4", "Breaking change affects 1.2.1: flowchart streaming protocol has changed.");
  await run([important, relevant, irrelevant]);
  await page.getByText(/v1\.2\.4 可能影响当前版本/).waitFor();
  assert.equal(nudges().length, 1);
  await run([important, relevant]);
  assert.equal(nudges().length, 1);
  assert.equal((await read()).messages.filter(m => m.detail?.background_task === watcher).length, 1);
  await toggle.click();
  await popover.getByRole("button", {name:"暂停", exact:true}).click();
  await popover.getByText("暂停", {exact:true}).waitFor();
  assert.equal((await read()).discovery.update, null);
  await page.keyboard.press("Escape");
  await page.locator(".discovery-glance").getByText(title, {exact:true}).waitFor({state: "hidden"});
  await send("为云仪继续关注 OpenUI", "已继续「云仪」的 OpenUI 关注。");
  assert.equal((await read()).discovery.watches[0].state, "启用");
  const configured = await state();
  await command("discovery.configure", {task: watcher, revision: configured.revision, installed:"1.2.4", urgent:false});
  await run([release("v1.2.5", "Breaking change affects 1.2.4: flowchart streaming protocol changed."), important]);
  assert.equal(nudges().length, 1);
  assert.equal((await read()).discovery.update.tag, "v1.2.5");
  await send("为云仪不用关注 OpenUI", "已停止「云仪」的 OpenUI 关注。");
  assert.equal((await read()).discovery.watches[0].state, "已停止");
  await command("trust.emergency_stop");
  assert.equal((await read()).discovery.blocked, true);
  await box.fill("开启全局执行授权");
  await box.press("Enter");
  const grant = page.getByRole("button", {name:/永久授权全部功能/});
  await grant.click();
  await wait(read, r => !r.discovery.blocked);
  assert.equal((await read()).discovery.watches[0].state, "已停止");
  await send("项目「星册」打算用 Tauri，怎么做桌面界面？", "星册可以用 Tauri 构建桌面界面。");
  await page.locator(".discovery-glance").getByText("关注 Tauri 的新进展", {exact:true}).waitFor();
  assert.equal((await read()).discovery.candidate.project, "星册");
  assert.equal((await read()).discovery.watches.length, 1);
  console.log("PASS 常驻示例、显式项目关注、基线、无关/静默/主动三档、重复抑制、换题、窄窗、刷新和暂停");
}
module.exports = { discovery };
