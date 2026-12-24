const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const almost = (x,y) => Math.abs(x-y) <= 2;

exports.answerDocument = async (page) => {
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const region = page.getByRole("region",{name:"当前回答",exact:true});
  const document = region.locator('article[data-status="完成"] [data-answer-document]');
  const send = async text => {
    await editor.fill(text); await editor.press("Enter");
  };
  const set = async (width,height)=>{
    await page.setViewportSize({width,height});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  };
  const shot=async name=>{
    const dir=process.env.YUNYI_VISUAL_EVIDENCE;
    if(dir) {
      const notice=page.getByRole("button",{name:"关闭发现提示",exact:true});
      if (await notice.isVisible()) await notice.click();
      fs.mkdirSync(dir,{recursive:true});
      await page.screenshot({path:path.join(dir,`${name}.png`),animations:"disabled"});
    }
  };
  await set(1440,900);
  await send("统一容器短解读：画一张流程图，并给一条短解释。");
  const unit = document.locator('[data-diagram-narration="compact"][data-answer-surface="light"]');
  const title=unit.getByRole("heading",{name:"产品从想法到交付",exact:true});
  const details = document.getByRole("heading",{name:"详细分析",exact:true});
  await details.waitFor();
  const state=()=>unit.evaluate(el=>{
    const root=el.closest('[data-answer-document]');
    const box = item => {
      const b=item.getBoundingClientRect();return [b.x,b.y,b.width,b.height,b.bottom];
    };
    const heading=el.querySelector("figcaption h3");
    const detail=[...root.querySelectorAll("h2")].find(node=>node.textContent==="详细分析");
    const note=el.querySelector(".reply-card-narration");
    return {title:box(heading), note:box(note), details:box(detail),
      group:box(el), columns:getComputedStyle(el).gridTemplateColumns,
      narrow:root.scrollWidth-root.clientWidth,
      detailsBg:getComputedStyle(detail.closest(".body")).backgroundColor};
  });
  const flow=await unit.locator(".panel-diagram").elementHandle();
  for (const [width,height] of [[1440,900],[1024,640],[445,475]]) {
    await set(width,height);
    await unit.evaluate(el=>el.closest(".thread").scrollTop=0);
    const m = await state();
    console.log("ANSWER_DOCUMENT",width,height,m);
    assert.equal(m.columns.split(" ").length,1);
    assert(almost(m.title[0],m.details[0]) && almost(m.title[0],m.note[0]), "flow heading, note and prose use a common start");
    assert(m.note[1] < m.title[1] && m.details[1]>m.group[1],"short note above, full analysis later");
    assert(m.narrow <= 1);
    assert.equal(m.detailsBg,"rgba(0, 0, 0, 0)");
    assert(await flow.evaluate(el=>el.isConnected));
    await shot(`answer-document-${width}`);
  }
  await set(1440,900);
  const initial=await state();
  const styles = await unit.evaluate(el=>{
    const readings = ["open","light","card"].map(material=>{
      el.dataset.answerSurface=material;
      const {x,y,width,height}=el.getBoundingClientRect();
      return [x,y,width,height];
    });
    el.dataset.answerSurface="light";
    return readings;
  });
  assert(styles.every(x=>x.every((value,i)=>almost(value,initial.group[i]))),"appearance does not alter geometry");
  await title.waitFor();
  await send("统一容器独立流程图：只画流程图。");
  await document.locator(':is([data-answer-shell="card"],[data-answer-surface="card"]) .panel-diagram').waitFor();
  await send("统一容器纯文字：只用文字说明。");
  await document.locator('[data-answer-surface="open"]').getByRole("heading",{name:"透明正文",exact:true}).waitFor();
  assert.equal(await document.locator('[data-answer-surface="card"],[data-answer-surface="light"]').count(),0);
  await send("首屏利润样例验证：只读离线演示数据，画三张折线图。");
  const group=document.locator('[data-layout-skeleton="focus"][data-viewport-focus]');
  await group.getByRole("figure",{name:"净利润",exact:true}).waitFor();
  await group.evaluate(e=>e.closest(".thread").scrollTop=0);
  await shot("global-focus-1440");
  const profit = group.getByRole("figure",{name:"净利润",exact:true});
  const figureTitle = await profit.getByRole("heading",{name:"净利润",exact:true}).boundingBox();
  const sectionTitle = await document.getByRole("heading",{name:"利润与现金流",exact:true}).boundingBox();
  assert(figureTitle && sectionTitle && almost(figureTitle.x,sectionTitle.x));
  const open = profit.getByRole("button",{name:"图表选项",exact:true});
  await open.press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  const table=group.getByRole("figure",{name:"净利润",exact:true}).getByRole("table");
  for (const value of ["20","18","14"]) await table.getByText(value,{exact:true}).first().waitFor();
  await set(1024,640);
  await table.getByText("14",{exact:true}).first().waitFor();
  const opening = document.locator("[data-answer-editorial]");
  await opening.getByRole("heading",{name:"营收增长，利润却连续下滑。",exact:true}).waitFor();
  const primary = group.locator("[data-answer-primary-card]");
  await primary.getByRole("figure",{name:"净利润",exact:true}).waitFor();
  await primary.getByText("盈利能力减弱，现金流也在下滑。",{exact:true}).waitFor();
  assert.equal(await group.locator("[data-answer-secondary-evidence] [data-low-density-plot]").count(),2);
  await document.locator("[data-answer-analysis]").getByText("作为后续研究",{exact:false}).waitFor();
  await send("全页经营对照验证：只读同一份离线样例，画三张折线图。");
  const hero=document.locator("[data-answer-hero]");
  await hero.waitFor();
  for (const value of ["-30%","-24%","+30%"]) await hero.getByText(value,{exact:true}).waitFor();
  const compare=document.locator('[data-layout-skeleton="comparison"]');
  const main=compare.getByRole("figure",{name:"净利润",exact:true});
  const first=await main.elementHandle();
  for (const [w,h] of [[1440,900],[1024,640],[445,475]]) {
    await set(w,h);
    await hero.evaluate(e=>e.closest(".thread").scrollTop=0);
    const b=await hero.locator(".reply-answer-hero-text").boundingBox();
    const k=await hero.locator("dl").boundingBox();
    const grid=await compare.boundingBox();
    assert(b && k && grid && grid.y > k.y);
    assert(w===445 ? k.y >= b.y+b.height-2 : k.x >= b.x+b.width-2);
    assert(await first.evaluate(el=>el.isConnected));
    await shot(`global-comparison-${w}`);
  }
  console.log("PASS unified answer surfaces and distinct comparison/focus layouts with original financial values");
};
