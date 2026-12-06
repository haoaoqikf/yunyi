/** 首段真实入口验收。受控 HTTP 只提供模型回复，不注册 CEO 专用领域或绕过业务判断。 */
const assert = require("node:assert/strict");
const { businessShot } = require("../support/business-evidence.cjs");

exports.ceoReview = async function ceoReview(page, { calls }) {
  const record = (id, expected, observed, status = "pass") =>
    console.log("CEO_BROWSER " + JSON.stringify({ id, expected, observed, status }));
  page.setDefaultTimeout(10000);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const discovery = page.getByRole("complementary", { name: "发现", exact: true });
  const ask = async (text) => { await editor.fill(text); await editor.press("Enter"); };
  const sent = () => calls.filter(call => call.method === "chat.send").length;
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  const tasks = page.getByRole("region", { name: "数据分析工作空间" });

  await page.getByRole("heading", { name: "今天想做什么？", exact: true }).waitFor();
  assert(await editor.isVisible());
  assert.equal(await discovery.count(), 0);
  assert.equal(await tasks.count(), 0);
  assert.equal(sent(), 0);
  await businessShot(page, "A01", "ceo-clean-start");
  record(1, "新账号极简待命", "输入可用，无推荐和工作台，未发送请求");

  await ask("早上九点有安排吗？");
  const ordinary = page.getByText("九点例会尚未开始。", { exact: true });
  await ordinary.waitFor();
  await page.reload();
  await ordinary.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert(await editor.isEnabled());
  record(2, "普通会话重开无弹窗抢占", "已保存答复重现，输入可用，没有弹窗");

  await ask("先给我看今天最重要的三件事");
  await page.getByText("等待模型响应", { exact: true }).waitFor();
  assert(await editor.isEnabled());
  record(6, "提交立即反馈，输入仍可用", "模型正文返回前看到等待状态，输入框可编辑");
  const first = page.getByText("晨报首要事项：今日交付计划 1000 台。", { exact: true });
  await first.waitFor();
  record(7, "重点先显示、其他区域独立加载", "正文先呈现；未验证各业务区块独立加载", "partial");

  await ask("把已有早报整理成可查看的本地网页");
  const brief = page.getByRole("button", { name: /delivery-brief\.html/ });
  await brief.waitFor();
  const process = page.getByRole("button", { name: "执行过程", exact: true }).last();
  await process.click();
  const steps = page.locator(".run-steps li");
  await steps.first().waitFor();
  assert(await steps.first().innerText());
  assert(!/create_web_artifact|\{"/.test(await steps.first().innerText()));
  record(8, "执行过程展开、没有原始工具协议", "实际生成网页工具有用户可读步骤；未覆盖失败与多工具", "partial");
  await process.click();
  await steps.first().waitFor({ state: "hidden" });
  // Use the public composer with an ordinary local CSV, not a fake structured domain.
  // Two source rows independently provide the exact business oracle from the acceptance plan.
  const files = page.locator('input[type=file][accept*="csv"]');
  await files.setInputFiles({
    name: "今日交付.csv", mimeType: "text/csv",
    buffer: Buffer.from("factory,reported,hold,plan\nA,540,40,560\nB,420,0,440\n"),
  });
  const draft = page.getByText("今日交付.csv", { exact: true });
  await draft.waitFor();
  await ask("打开今日交付，读取这份 CSV，显示按工厂的计划与实绩。");
  const knownGap = page.getByText(/当前版本只会按已支持的工作台格式处理材料/);
  const opened = await Promise.race([
    tasks.waitFor({ timeout: 10000 }).then(() => true),
    knownGap.waitFor({ timeout: 10000 }).then(() => false),
  ]);
  if (opened) {
    assert(await editor.isVisible());
    record(11, "通用 CSV 进入交付工作台", "已打开工作空间；数字另验");
  } else {
    assert.equal(await tasks.count(), 0);
    const req = calls.findLast(call => call.method === "chat.send");
    assert.equal(req.params.structured_files[0].name, "今日交付.csv");
    record(11, "通用 CSV 进入交付工作台", "正式核心拒绝非已支持工作台格式；未注册测试领域", "gap");
    await page.getByRole("button", { name: "移除 今日交付.csv", exact: true }).click();
  }

  // Open the actual registered HTML resource; using scripted provider content does not bypass rendering.
  await brief.click();
  const preview = page.getByRole("complementary", { name: "delivery-brief.html 资源面板" });
  await preview.frameLocator("iframe").getByRole("heading", { name: "今日交付摘要", exact: true }).waitFor();
  assert.match(await preview.locator("iframe").getAttribute("sandbox"), /allow-scripts/);
  assert(!/allow-same-origin/.test(await preview.locator("iframe").getAttribute("sandbox")));
  record(28, "本地 HTML 受限预览", "实际登记 HTML 在无同源权限的 iframe 呈现；未覆盖外链点击", "partial");

  // Validate reflow later in the plan after other desktop workflows.
  await preview.getByRole("button", { name: "关闭", exact: true }).click();
  await preview.waitFor({ state: "hidden" });
  assert(await editor.isVisible());
  await ask("打开历史");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  const search = history.getByRole("searchbox", { name: "搜索历史", exact: true });
  await editor.fill("这是一条未发送的交接草稿");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await ordinary.waitFor();
  assert.equal(await editor.inputValue(), "这是一条未发送的交接草稿");
  record(70, "在历史界面编辑的草稿，返回后不丢失",
    "返回后草稿逐字相同；从别的入口带草稿进入历史未测", "partial");
  await ask("打开历史");
  await search.fill("不存在的验收记录 73XY");
  await history.getByText("没有找到历史记录。", { exact: true }).waitFor();
  await search.clear();
  await history.getByRole("button").filter({ hasText: "早上九点有安排吗？" }).first().waitFor();
  record(95, "无匹配提示明确，清除能返回列表", "历史搜索没有结果；清除后晨间问答重新可见");
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const answer = page.locator('article[data-author="assistant"]').filter({ hasText: "交付摘要已生成，是模拟资料。" });
  const copy = answer.getByRole("button", { name: "复制回答", exact: true });
  await copy.focus();
  await copy.press("Enter");
  await answer.getByRole("status").filter({ hasText: "已复制" }).waitFor();
  await editor.fill("");
  await editor.press("Control+V");
  assert.equal(await editor.inputValue(), "交付摘要已生成，是模拟资料。");
  record(99, "复制回答后可粘贴干净正文", "真实剪贴板粘贴仅含答复，不含执行日志、HTML 协议或文件按钮");
  await brief.click();
  await page.setViewportSize({ width: 420, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await preview.waitFor();
  assert(await editor.isVisible());
  assert(await fit());
  await businessShot(page, "W03", "ceo-html-narrow-dark");
  record(113, "窄窗能读证据并继续输入、无整页横向溢出", "420px 深色、HTML 布局保持可用；未覆盖完整交付三栏降级", "partial");
  await preview.getByRole("button", { name: "关闭", exact: true }).click();
  await preview.waitFor({ state: "hidden" });
  await ask("道一声晚安");
  await page.getByText("今天辛苦了。", { exact: true }).waitFor();
  assert.equal(await tasks.count(), 0);
};
