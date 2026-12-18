const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

async function verifyOrchestration(page, {calls,holdResponse,data}) {
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const ask = async text=>{await editor.fill(text);await editor.press("Enter");};
  const now=()=>Number(process.hrtime.bigint()/1000000n);
  const timings={};
  const grid=page.locator(".scene-grid");
  const html=page.getByRole("complementary",{name:"护城河五类壁垒.html 资源面板",exact:true});
  const sandbox=html.frameLocator("iframe");
  const base=page.getByRole("region",{name:"数据分析工作空间"});
  const close = async pane=>{await pane.getByRole("button",{name:"收起",exact:true}).click();await pane.waitFor({state:"hidden"});};
  const shot = async name=>{
    if (!process.env.YUNYI_ORCHESTRATION_EVIDENCE) return;
    fs.mkdirSync(process.env.YUNYI_ORCHESTRATION_EVIDENCE,{recursive:true});
    await page.screenshot({path:path.join(process.env.YUNYI_ORCHESTRATION_EVIDENCE,name+".png"),animations:"disabled"});
  };
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  let start=now();
  const plainBeforeOpen = calls.filter(c=>c.method==="chat.send").length;
  start=now();
  await ask("打开这个网页");
  await sandbox.getByRole("heading",{name:"护城河五类壁垒"}).waitFor();
  timings.openArtifact=now()-start;
  assert.equal(calls.filter(c=>c.method==="chat.send").length,plainBeforeOpen);
  assert.equal(await html.locator("iframe").getAttribute("sandbox"),"allow-scripts");
  assert.equal(await page.evaluate(()=>window.__nativePreviewOps.length),0);
  await sandbox.getByRole("textbox",{name:"研究笔记"}).fill("保留这段输入");
  const frame=await html.locator("iframe").elementHandle();
  await close(html);
  await ask("右边打开原文");
  const originalChoices = page.getByRole("region",{name:"选择要打开的内容"});
  await originalChoices.getByRole("button",{name:"研究原文.pdf"}).click();
  const pdf = page.getByRole("complementary",{name:"研究原文.pdf 资源面板",exact:true});
  await pdf.waitFor();
  assert.equal(await grid.getAttribute("data-placement"),"compare");
  assert.equal(calls.filter(c=>c.method==="chat.send").length,plainBeforeOpen);
  await close(pdf);
  start=now();
  await ask("什么是转换成本？");
  await page.getByText("换供应商要付出的代价就是转换成本。",{exact:true}).waitFor();
  timings.firstAnswer=now()-start;
  if (process.env.YUNYI_ORCHESTRATION_TIMING_ONLY === "1") {
    console.log("ORCHESTRATION_TIMING "+JSON.stringify(timings));
    return;
  }
  const beforeCompound = calls.filter(c=>c.method==="workspace.open_content").length;
  const beforeCompoundChat = calls.filter(c=>c.method==="chat.send").length;
  start=now();
  await ask("说明转换成本，旁边打开护城河五类壁垒.html 网页，一起对照。");
  const composedAnswer = page.getByRole("region",{name:"当前回答",exact:true}).locator("[data-answer-composition]")
    .filter({hasText:"对照结论：转换成本越高，客户越不愿迁移。"});
  await composedAnswer.waitFor();
  const originalAnswer = await composedAnswer.elementHandle();
  timings.compoundAnswer=now()-start;
  await sandbox.getByRole("heading",{name:"护城河五类壁垒"}).waitFor();
  assert.equal(await grid.getAttribute("data-placement"),"compare");
  assert.equal(await composedAnswer.count(),1,"并排打开原文仍使用标准回答编排根");
  const layout = await Promise.all([composedAnswer.boundingBox(),html.boundingBox()]);
  assert(layout[0] && layout[1] && layout[0].x+layout[0].width <= layout[1].x + 1,
    "正文和原文是同一工作区内的并排内容");
  timings.compoundWorkspace=now()-start;
  assert.equal(calls.filter(c=>c.method==="workspace.open_content").length,beforeCompound);
  assert.equal(calls.filter(c=>c.method==="chat.send").length,beforeCompoundChat+1);
  await shot("00-回答与资料一轮呈现");
  const firstFrame = await html.locator("iframe").elementHandle();
  assert.equal(await sandbox.getByRole("textbox",{name:"研究笔记"}).inputValue(),"保留这段输入");
  await sandbox.getByRole("textbox",{name:"研究笔记"}).fill("跨任务保存");
  await ask("查看后台任务");
  await page.getByRole("region",{name:"后台任务",exact:true}).waitFor();
  assert.equal(await html.isVisible(),false);
  start=now();
  await page.getByRole("button",{name:"返回对话",exact:true}).click();
  await html.waitFor();
  assert.equal(await sandbox.getByRole("textbox",{name:"研究笔记"}).inputValue(),"跨任务保存");
  assert(await firstFrame.evaluate(el=>el.isConnected));
  assert(await originalAnswer.evaluate(el=>el.isConnected),"从后台任务返回后统一回答不重新创建");
  timings.restoreFromTasks=now()-start;
  await close(html);

  await page.locator('input[type=file][accept*="csv"]').setInputFiles({
    name:"营收示例.csv",mimeType:"text/csv",buffer:Buffer.from("地区,销售额,月份\n华东,120,2026-10\n华北,80,2026-11\n华东,150,2026-12\n"),
  });
  await ask("分析这份销售数据");
  await base.getByText(/营收示例.csv.*3 \/ 3 行/).first().waitFor();
  await ask("只保留华东");
  await base.getByText(/营收示例.csv.*2 \/ 3 行.*华东/).first().waitFor();
  await ask("按月份分组，汇总销售额");
  const visual = base.locator('[data-result-block="visual"]').locator("svg, canvas").first();
  await visual.waitFor();
  const chartNode = await visual.elementHandle();

  await ask("打开昨天做的那个护城河演示网页，我想并排对照");
  await html.waitFor();
  await base.waitFor();
  assert.equal(await grid.getAttribute("data-placement"),"compare");
  assert.equal(await sandbox.getByRole("textbox",{name:"研究笔记"}).inputValue(),"跨任务保存");
  await shot("01-工作台与网页并排");

  const sameFrame=async()=>assert(await frame.evaluate(el=>el.isConnected && el===document.querySelector('.resource-panel:not([hidden]) iframe')));
  await sameFrame();
  const divider=page.getByRole("separator",{name:"调整预览大小"});
  const beforeDrag=Number(await divider.getAttribute("aria-valuenow"));
  const grip=await divider.boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
  await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2-110,grip.y+grip.height/2,{steps:5});
  await page.mouse.up();
  assert(Number(await divider.getAttribute("aria-valuenow"))>beforeDrag);
  await ask("恢复刚才的布局");
  assert.equal(Number(await divider.getAttribute("aria-valuenow")),beforeDrag);
  await sameFrame();
  const width=async()=> (await html.boundingBox()).width;
  const prior=await width();
  start=now();
  await ask("网页宽一点");
  await page.waitForFunction(before => document.querySelector(".resource-panel:not([hidden])")?.getBoundingClientRect().width > before + 20,prior);
  timings.resize=now()-start;
  await sameFrame();
  await ask("恢复刚才的布局");
  assert(Math.abs(await width()-prior)<2);

  await page.setViewportSize({width:950,height:960});
  await divider.waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await divider.press("End");
  const widest = await width();
  const visualShare = widest / (await grid.boundingBox()).width * 100;
  await divider.press("ArrowRight");
  assert(await width() < widest - 10,
    "窗口宽度受限时，End 后按一次向右键也应立即把预览变窄");
  assert(Math.abs(Number(await divider.getAttribute("aria-valuemax"))-visualShare) <= .15,
    "分隔条向读屏报告的上限必须和实际可用宽度一致");
  await ask("恢复刚才的布局");
  await ask("恢复刚才的布局");
  await page.setViewportSize({width:1440,height:960});
  await divider.waitFor();
  await sameFrame();

  await ask("原文移到图表下面");
  assert.equal(await grid.getAttribute("data-placement"),"stack");
  await sameFrame();
  await page.setViewportSize({width:1440,height:800});
  await divider.waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await divider.press("Home");
  const shortest = (await html.boundingBox()).height;
  const verticalShare = shortest / (await grid.boundingBox()).height * 100;
  await divider.press("ArrowUp");
  assert((await html.boundingBox()).height > shortest + 10,
    "上下排列时从实际最小高度增大，第一次按键必须有响应");
  assert(Math.abs(Number(await divider.getAttribute("aria-valuemin"))-verticalShare) <= .15);
  await ask("恢复刚才的布局");
  await ask("恢复刚才的布局");
  await page.setViewportSize({width:1440,height:960});
  await ask("恢复刚才的布局");
  await ask("把这两块布局重新整理一下");
  await page.waitForFunction(()=>document.querySelector(".scene-grid")?.dataset.placement==="stack");
  assert(calls.some(c=>c.method==="workspace.plan_layout"));
  await sameFrame();
  await ask("并排看");
  await divider.focus();
  await page.setViewportSize({width:560,height:870});
  const tabs=page.getByRole("navigation",{name:"切换工作区内容"});
  const previewTab=tabs.getByRole("button",{name:"预览内容"});
  await previewTab.waitFor();
  assert.equal(await previewTab.evaluate(button => document.activeElement === button), true,
    "窄窗以页签替换分隔条时，键盘焦点应接到当前页签");
  await tabs.getByRole("button",{name:"工作内容"}).click();
  await base.getByText(/营收示例.csv.*2 \/ 3 行.*华东/).first().waitFor();
  await previewTab.click();
  await sandbox.getByRole("textbox",{name:"研究笔记"}).waitFor();
  assert.equal(await sandbox.getByRole("textbox",{name:"研究笔记"}).inputValue(),"跨任务保存");
  await shot("02-窄窗用页签保留网页");
  await previewTab.focus();
  await page.setViewportSize({width:1440,height:960});
  await divider.waitFor();
  assert.equal(await divider.evaluate(separator => document.activeElement === separator), true,
    "放宽窗口后，应把原页签焦点交回尺寸分隔条");
  await editor.focus();
  await page.setViewportSize({width:560,height:870});
  await previewTab.waitFor();
  assert.equal(await editor.evaluate(input => document.activeElement === input), true,
    "正在输入指令时，响应式切换不能抢走输入焦点");
  await page.setViewportSize({width:1440,height:960});
  await divider.waitFor();
  await ask("只看原文");
  assert.equal(await base.isVisible(),false);
  await sameFrame();
  await ask("恢复刚才的布局");
  await base.waitFor();
  assert(await chartNode.evaluate(el=>el.isConnected), "只改布局，不重挂图表");
  await ask("只保留华北");
  await base.getByText(/营收示例.csv.*1 \/ 3 行.*华北/).first().waitFor();
  await sameFrame();

  await ask("右边打开原文");
  const csv = page.getByRole("complementary",{name:"营收示例.csv 资源面板",exact:true});
  await csv.waitFor();
  await base.waitFor();
  assert.equal(await grid.getAttribute("data-placement"),"compare");
  await ask("只看原文");
  await base.waitFor({state:"hidden"});
  await csv.waitFor();
  await ask("恢复刚才的布局");
  await base.getByText(/营收示例.csv.*1 \/ 3 行.*华北/).first().waitFor();
  await close(csv);

  await ask("打开昨天做的那个护城河演示网页，我想并排对照");
  await html.waitFor();
  await sameFrame();
  await ask("打开 https://example.org/filing 看一下");
  const remote=page.getByRole("complementary",{name:/网页预览/});
  await remote.waitFor();
  await page.waitForFunction(()=>window.__nativePreviewOps.some(item=>item.action==="open"&&item.url==="https://example.org/filing"));
  const opened = await page.evaluate(()=>window.__nativePreviewOps.filter(item=>item.action==="open").map(item=>item.id));
  assert.equal(await base.isVisible(),false);
  await ask("并排看");
  await base.waitFor();
  await page.waitForFunction(id=>window.__nativePreviewOps.some(item=>item.action==="layout"&&item.id===id),opened[0]);
  assert.deepEqual(await page.evaluate(()=>window.__nativePreviewOps.filter(item=>item.action==="open").map(item=>item.id)),opened);
  await close(remote);
  await sameFrame();
  await base.getByText(/营收示例.csv.*1 \/ 3 行.*华北/).first().waitFor();
  assert.equal(calls.filter(c=>c.method==="browser.open").length,0);
  await ask("先不看这个，打开 https://example.org/other");
  await remote.waitFor();
  assert.equal(await base.isVisible(),false);
  await close(remote);
  await sameFrame();
  await base.waitFor();

  const hold = holdResponse(c=>c.method==="workspace.open_content" && c.params.text==="打开昨天做的护城河网页");
  await ask("打开昨天做的护城河网页");
  await hold.arrived;
  { const input = page.getByRole("textbox", {name:"消息"}); await input.fill("查看连续对话"); await input.press("Enter"); }
  await page.getByRole("region",{name:"连续对话"}).waitFor();
  hold.release();
  assert.equal(await html.isVisible(),false);
  await page.getByRole("button",{name:"返回现场",exact:true}).click();
  await base.waitFor();

  const nativeBefore = await page.evaluate(()=>window.__nativePreviewOps.filter(op=>op.action==="open").length);
  const local = holdResponse(c=>c.method==="workspace.open_content" && c.params.text.includes("cancel-test"));
  await ask("打开 https://example.org/cancel-test");
  await local.arrived;
  const footer=page.locator(".command-status");
  await footer.getByText("正在打开网页",{exact:true}).waitFor();
  assert(await base.isVisible(),"查找网页期间保留当前工作台");
  await shot("03-等待打开网页保留工作台");
  const stop=footer.getByRole("button",{name:"停止",exact:true});
  await stop.click();
  await stop.waitFor({state:"detached"});
  local.release();
  await editor.fill("保留这段草稿");
  await base.waitFor();
  assert.equal(await page.evaluate(()=>window.__nativePreviewOps.filter(op=>op.action==="open").length),nativeBefore,
    "停止后迟到的网页不得覆盖界面");
  assert.equal(await editor.inputValue(),"保留这段草稿");

  const rows=execFileSync(process.env.YUNYI_TEST_PYTHON || "python",["-c",
    "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print(c.execute(\"select count(*) from agent_step where title in ('export_resource','start_command','shell')\").fetchone()[0])",
    path.join(data,"yunyi.sqlite3")],{encoding:"utf8"}).trim();
  assert.equal(rows,"0");

  const compoundLayout = "把网页移到下面，然后解释营收变化";
  const requestStart = calls.length;
  await ask(compoundLayout);
  for (let attempt = 0; attempt < 80 && !calls.slice(requestStart).some(c => c.method === "chat.send"); attempt++)
    await new Promise(resolve => setTimeout(resolve, 25));
  const submitted = calls.slice(requestStart);
  assert(submitted.some(c => c.method === "chat.send" && c.params.text === compoundLayout),
    "有第二项意图时不能只调整布局；须把整句交给问答链路");
  assert(!submitted.some(c => c.method === "workspace.plan_layout"), "不能由只读布局规划丢掉分析指令");
  console.log("PASS 已有网页直开、模型找历史、只读布局、窄窗页签、原状态返回和迟到拦截 "+JSON.stringify(timings));
}
module.exports={verifyOrchestration};
