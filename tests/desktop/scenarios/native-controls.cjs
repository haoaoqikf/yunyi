const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const editor=page=>page.getByRole("textbox",{name:"消息",exact:true});
async function shot(page,name){
  const dir=process.env.YUNYI_VISUAL_EVIDENCE;
  if(dir){fs.mkdirSync(dir,{recursive:true});await page.screenshot({path:path.join(dir,name)});}
}
async function send(page,text){
  await editor(page).fill(text);
  await editor(page).press("Enter");
}
exports.controlled=async page=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await send(page,"交互组件隔离验收：生成交互表单并展示图表和表格，不联网。");
  const panel=page.locator('article[data-status="完成"][data-author="assistant"] .panel').filter({has:page.locator('section[aria-label="筛选与参数"]')});
  await panel.waitFor({timeout:18000});
  const table=panel.locator(".panel-table");
  const rows=()=>table.locator("tbody tr");
  assert.equal(await rows().count(),6);
  const multi=panel.getByRole("group",{name:"公司",exact:true});
  const chart=panel.getByRole("figure",{name:"按日期比较",exact:true});
  await chart.getByRole("button",{name:"图表选项",exact:true}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const details=chart.getByRole("table");
  await details.waitFor();
  const extract=()=>details.locator("tbody tr").allTextContents();
  assert((await extract()).join("").includes("15"));
  await multi.getByRole("checkbox",{name:"乙",exact:true}).uncheck();
  assert.equal(await rows().count(),3);
  assert(!(await extract()).join("").includes("15"));
  await panel.getByLabel("日期范围开始",{exact:true}).fill("2026-02-01");
  assert.equal(await rows().count(),2);
  assert(!(await extract()).join("").includes("2026-01-01"));
  await panel.getByRole("slider",{name:"编号区间上限"}).press("ArrowLeft");
  assert.equal(await rows().count(),1);
  assert((await rows().first().textContent()).includes("20"));
  await panel.getByLabel("搜索公司",{exact:true}).fill("不存在");
  assert.equal(await rows().count(),0);
  await table.getByText("没有符合当前条件的数据").waitFor();
  await panel.getByLabel("搜索公司",{exact:true}).fill("甲");
  assert.equal(await rows().count(),1);
  await panel.getByRole("radio",{name:"双倍"}).check();
  await panel.getByRole("checkbox",{name:"启用加成"}).check();
  assert.equal((await panel.locator(".panel-metric-value").textContent()).trim(),"40");
  await multi.getByRole("checkbox",{name:"甲",exact:true}).uncheck();
  await panel.getByText("没有符合当前条件的数据").first().waitFor();
  assert(await panel.getByRole("button",{name:"继续分析"}).isDisabled());
  await multi.getByRole("checkbox",{name:"甲",exact:true}).check();
  await panel.getByRole("button",{name:"恢复默认"}).click();
  assert.equal(await rows().count(),6);
  assert.equal(await panel.getByLabel("搜索公司",{exact:true}).inputValue(),"");
  assert.equal(await panel.locator(".panel-metric-value").textContent(),"10");
  await multi.getByRole("checkbox",{name:"乙",exact:true}).uncheck();
  await panel.getByLabel("日期范围开始",{exact:true}).fill("2026-02-01");
  await panel.getByRole("slider",{name:"编号区间上限"}).press("ArrowLeft");
  await panel.getByLabel("搜索公司",{exact:true}).fill("甲");
  await panel.getByRole("radio",{name:"双倍"}).check();
  await panel.getByRole("checkbox",{name:"启用加成"}).check();
  await panel.getByRole("button",{name:"应用条件"}).click();
  await panel.getByText("已应用当前条件。").waitFor();
  const close=page.getByRole("button",{name:"关闭发现提示",exact:true});
  if(await close.isVisible()) await close.click();
  // A deliberate scroll disengages the chat's follow-tail mode for a full-window capture.
  await page.mouse.move(320,250); await page.mouse.wheel(0,-2000);
  await page.waitForTimeout(250);
  await shot(page,"原生交互-宽窗.png");
  await page.setViewportSize({width:445,height:475});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  assert.equal(await panel.getByLabel("搜索公司",{exact:true}).inputValue(),"甲");
  assert.equal(await rows().count(),1);
  await panel.locator('section[aria-label="筛选与参数"]').evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}));
  await shot(page,"原生交互-窄窗.png");
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await panel.getByRole("button",{name:"继续分析"}).click();
  assert.equal(await editor(page).inputValue(),"请根据当前面板选定的条件和参数继续分析。");
  await panel.getByRole("button",{name:"继续分析"}).click();
  assert.equal(await editor(page).inputValue(),"请根据当前面板选定的条件和参数继续分析。");
  await editor(page).press("Enter");
  await page.getByText("已收到当前选定的条件。",{exact:true}).waitFor({timeout:18000});
  console.log("PASS native controls: input/multi/date/range, linked chart/table, numeric computation, keyboard, empty state, explicit submit and narrow layout");
};
exports.live=async(page,timeout)=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await send(page,"请生成一个原生交互表单，不联网、不生成网页：使用虚构数据，甲公司2024年10、2025年20；乙公司2024年5、2025年9。原生多选控件选择公司，区间滑块选择2024至2025年，联动一张折线图和一张明细表；再加文本输入框填写分析备注、日期选择器选择报告日期、继续分析提交按钮。请用云仪内置控件，注意全部五种能操作。");
  const panel=page.locator('article[data-author="assistant"] .panel').filter({has:page.locator(".panel-choice-group")});
  await panel.waitFor({timeout});
  await page.locator('article[data-author="assistant"][data-status="完成"]').last().waitFor({timeout});
  const section=page.locator('article[data-author="assistant"][data-status="完成"]').last();
  console.log("REAL_CONTROL_COUNTS",JSON.stringify({
    input:await section.locator('input[type="text"],textarea[data-slot="textarea"]').count(),
    date:await section.locator('input[type="date"],input[type="datetime-local"]').count(),
    slider:await section.getByRole("slider").count(), checkbox:await section.getByRole("checkbox").count(),
    button:await section.locator(".panel-control-action button").count(),
  }));
  assert(await section.locator('input[type="text"],textarea[data-slot="textarea"]').count()>0);
  assert(await section.locator('input[type="date"],input[type="datetime-local"]').count()>0);
  assert(await section.getByRole("slider").count()>=2);
  assert(await section.getByRole("checkbox").count()>=2);
  assert(await section.locator(".panel-control-action button").count()>0);
  const chart=section.locator(".panel-chart").first();
  const details=section.locator(".panel-table table").first();
  await chart.waitFor({timeout});
  await details.waitFor({timeout});
  await chart.getByRole("button",{name:"图表选项"}).click();
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
  const data=chart.getByRole("table");
  await data.waitFor();
  const check=async(table,values,absent=[])=>{
    const cells=await table.locator("tbody td,tbody th").allTextContents();
    const numbers=cells.map(cell=>/^\s*(?:[+−-]?\d+(?:\.\d+)?)(?:\s*万元)?\s*$/.test(cell)?Number.parseFloat(cell):NaN);
    for(const value of values) assert(numbers.includes(value),"missing original observation "+value+" in "+JSON.stringify(cells));
    for(const value of absent) assert(!numbers.includes(value),"unselected observation "+value+" still present");
  };
  await check(data,[10,20,5,9]);await check(details,[10,20,5,9]);
  const box=section.getByRole("checkbox",{name:/乙/}).first();
  await box.uncheck();
  await check(data,[10,20],[5,9]);await check(details,[10,20],[5,9]);
  await box.check();
  await check(data,[10,20,5,9]);await check(details,[10,20,5,9]);
  await page.mouse.move(320,250);await page.mouse.wheel(0,-2000);await page.waitForTimeout(250);
  await shot(page,"真实模型-交互控件.png");
  console.log("PASS real model generated all five native control types");
};
