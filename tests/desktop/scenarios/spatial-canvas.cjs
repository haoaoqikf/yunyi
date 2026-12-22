const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

async function spatialCanvas(page){
 const evidence=process.env.YUNYI_VISUAL_EVIDENCE;
 await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
 await page.setViewportSize({width:1440,height:900});
 await page.getByText("本地核心已连接",{exact:true}).waitFor();
 const editor=page.getByRole("textbox",{name:"消息",exact:true});
 const result=page.getByRole("region",{name:"当前回答",exact:true});
 await editor.fill("空间排版合成验证：使用独立图形和长篇说明比较样例财务指标，不联网。");
 await editor.press("Enter");
 const summary=result.getByRole("heading",{name:"三项指标同步改善",exact:true});
 const detail=result.getByRole("heading",{name:"完整解读",exact:true});
 const source=result.getByRole("link",{name:"示例年度报告",exact:true});
 const charts=["营收","净利润","业务贡献"].map(name=>result.getByRole("figure",{name,exact:true}));
 await summary.waitFor();
 for(const figure of charts) await figure.locator(".plot svg").waitFor();
 const sameNode=await charts[0].elementHandle();
 const canvas=result.locator(".reply-section-figures[data-figure-layout=canvas]");
 await canvas.waitFor();
 assert.equal(await canvas.locator(":scope > .reply-chart-slot").count(),3);
 // Test the initial view before scrolling for screenshots or keyboard actions.
 await page.waitForFunction(() => {
   const thread = document.querySelector('.thread[aria-label="当前回答"]');
   const briefing = thread?.querySelector('.reply-spatial-brief');
   const chart = thread?.querySelector('[data-figure-layout="canvas"] .reply-chart-slot');
   if (!thread || !briefing || !chart) return false;
   const frame = thread.getBoundingClientRect();
   const start = briefing.getBoundingClientRect();
   return start.top >= frame.top - 1 && chart.getBoundingClientRect().top < frame.bottom;
 }, null, {timeout:5000});

 async function bbox(el){return el.boundingBox();}
 async function check(width,height){
   await page.setViewportSize({width,height});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const [a,d,s,...marks]=await Promise.all([bbox(summary),bbox(detail),bbox(source),...charts.map(bbox)]);
   const overflows=await result.evaluate(el=>({
      max:el.scrollWidth-el.clientWidth,doc:document.documentElement.scrollWidth-innerWidth,
   }));
   const slots=await Promise.all((await canvas.locator(":scope > .reply-chart-slot").all()).map(bbox));
   assert(slots.length===3 && slots.every(Boolean));
   const frames=slots;
   const pairs=frames.slice(1);
   const sameTop=Math.abs(pairs[0].y-pairs[1].y)<=2;
   const edgesAligned=Math.abs(frames[0].x-Math.min(...pairs.map(b=>b.x)))<=2 &&
     Math.abs((frames[0].x+frames[0].width)-Math.max(...pairs.map(b=>b.x+b.width)))<=2;
   console.log("SPATIAL",JSON.stringify({width,a:a?.y,d:d?.y,s:s?.y,figures:marks.map(x=>[x.x,x.y,x.width,x.height]),
     slots:frames.map(x=>[x.x,x.y,x.width,x.height]),sameTop,edgesAligned,overflows}));
   assert(a&&marks.every(Boolean));
   assert(marks.every(b=>a.y+a.height<=b.y+2),"主要结论须先于图表");
   assert(d&&marks.every(b=>d.y>=b.y+b.height-2),"完整解读须位于图表之后");
   assert(s&&s.y>=d.y+d.height-2,"来源须位于详细解读之后");
   assert(overflows.max<=1&&overflows.doc<=1,"阅读区域不能横向溢出");
   if(width===445){
     assert(!sameTop&&Math.abs(pairs[0].x-pairs[1].x)<=2,"窄窗顺序堆叠并对齐");
   } else if(width===1440) {
     assert(sameTop && Math.abs(frames[0].y-pairs[0].y)<=2 && frames[0].x<pairs[0].x && pairs[0].x<pairs[1].x,
       "宽窗三张子卡同排、从左到右");
   } else if(width===1024) {
     assert(sameTop && frames[0].y+frames[0].height<=pairs[0].y+2 && edgesAligned,
       "中宽主区第一图独占一行，其余两图并排且对齐");
   }
   if(evidence){
     fs.mkdirSync(evidence,{recursive:true});
     await summary.evaluate(el=>el.scrollIntoView({block:"start",behavior:"instant"}));
     await page.screenshot({path:path.join(evidence,width+".png"),animations:"disabled"});
   }
 }
 await check(1440,900);
 await check(1024,640);
 await check(445,475);
 const menu=charts[0].getByRole("button",{name:"图表选项",exact:true});
 await menu.press("Enter");
 await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
 const table=charts[0].getByRole("table",{name:"图表数据"});
 const cell=table.getByText("75",{exact:true}).first();
 await cell.waitFor();
 await page.setViewportSize({width:1440,height:900});
 await cell.waitFor();
 await page.setViewportSize({width:445,height:475});
 await cell.waitFor();
 const finalNode=await charts[0].elementHandle();
 assert(await sameNode.evaluate((el,after)=>el.isConnected&&el===after,finalNode),
   "断点切换不删除图表实例");
 await page.setViewportSize({width:1600,height:900});
 await editor.fill("聚焦净利润");
 await editor.press("Enter");
 const focus=canvas.locator('[data-chart-slot="净利润"][data-spatial-focus]');
 await focus.waitFor();
 const overview=await Promise.all((await canvas.locator(":scope > .reply-chart-slot").all()).map(bbox));
 assert(overview[1].width>overview[0].width*1.2 && overview[1].width>overview[2].width*1.2,
   "画布足够宽时给焦点子卡更多空间");
 await cell.waitFor();
 assert(await sameNode.evaluate((el,after)=>el===after&&el.isConnected,finalNode),
   "切换焦点保持原图实例与已打开的数据表");
 await editor.fill("恢复图表布局");
 await editor.press("Enter");
 await focus.waitFor({state:"detached"});
 await finalNode.dispose();
 await sameNode.dispose();
 console.log("PASS spatial report, original chart/data table retained across widths");

 await editor.fill("模糊引用财务图合成验证：使用合成样例，说明三项指标，不联网。");
 await editor.press("Enter");
 await result.getByRole("heading",{name:"指标有所变化",exact:true}).waitFor();
 const supplemental=result.getByRole("region",{name:"补充图表",exact:true});
 await supplemental.getByRole("heading",{name:"补充图表",exact:true}).waitFor();
 const actual=await supplemental.locator(".reply-chart-slot").count();
 assert.equal(actual,3,"所有未绑定图表有明确补充图表区域");
 console.log("PASS ambiguous report explicitly marks 3 supplemental charts");
}

module.exports={spatialCanvas};
