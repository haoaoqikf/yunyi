const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {auditPair} = require("../support/pair-audit.cjs");

async function runSoloCharts(page, data, group) {
  page.setDefaultTimeout(11000);
  const manifest = JSON.parse(fs.readFileSync(path.join(data,"solo-chart-manifest.json"),"utf8"));
  const evidence = process.env.YUNYI_SOLO_CHART_EVIDENCE;
  const results = [];
  const viewport = {
    wide:{width:1440,height:1040}, narrow:{width:390,height:845}, preview:{width:1200,height:960},
  };
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  if (evidence) fs.mkdirSync(evidence,{recursive:true});
  async function move(mode) {
    await page.setViewportSize(viewport[mode]);
    await page.emulateMedia({colorScheme:mode==="narrow"?"dark":"light",reducedMotion:"reduce"});
  }
  async function save(figure, item, mode) {
    if (evidence) await figure.screenshot({path:path.join(evidence,`${item.id}-${item.kind}-${mode}.png`),animations:"disabled"});
  }
  async function read(figure,item) {
    const menu = figure.locator(".ds-action-disclosure > summary");
    await menu.press("ArrowDown");
    const isDiagram = item.type==="diagram";
    const button = figure.getByRole("button",{name:isDiagram?"查看文字结构":"数据",exact:true});
    assert(await button.isVisible(), "键盘应能打开实际图形菜单");
    await button.press("Enter");
    const panel = isDiagram ? figure.locator(".diagram-transcript") : figure.getByRole("table",{name:"图表数据",exact:true});
    await panel.waitFor();
    const contents = (await panel.innerText()).replace(/\s+/gu, " ");
    for (const needle of item.needles) assert(contents.includes(needle),`${item.id} 明细缺值：${needle}（${contents}）`);
    if (isDiagram) {
      assert.equal(await panel.locator("ol > li").count(),item.edgeCount,`${item.kind} 的文字结构应保留边及方向`);
    } else {
      const point = panel.getByRole("button").first();
      await point.press("Enter");
      await figure.getByText(/^已选：/).or(figure.getByRole("status",{name:/^已选：/})).first().waitFor();
    }
    await menu.press("ArrowDown");
    await button.press("Enter");
    await panel.waitFor({state:"hidden"});
  }
  for (const item of manifest) {
    const result={...item};
    results.push(result);
    try {
      await move("wide");
      await editor.fill(`请看一张独立图形样例 ${item.id}`);
      await editor.press("Enter");
      const reply = page.locator('article[data-author="assistant"][id^="msg-"]').filter({has:page.getByText(item.headline,{exact:true})}).last();
      const panel = reply.getByRole("region",{name:item.title,exact:true});
      const figure = panel.getByRole("figure",{name:item.title,exact:true});
      await figure.waitFor();
      assert.equal(await figure.getAttribute(item.type==="chart"?"data-chart-kind":"data-diagram-kind"),item.kind);
      for (const mode of ["wide","narrow"]) {
        await move(mode);
        await figure.scrollIntoViewIfNeeded();
        result[mode]=await auditPair(panel,{figureCount:1,narrow:mode==="narrow",expectedWidth:mode==="wide"?736:390});
        await save(figure,item,mode);
      }
      await move("wide");
      assert(await figure.evaluate(el => el.getAnimations({subtree:true}).every(a => a.playState!=="running")),
        "系统减少动效时图形不应有 CSS 动画正在播放");
      if (item.kind==="line") {
        const dots = figure.locator(".openui-line-chart-dot");
        assert.equal(await dots.count(),5,"五个真实观察点对应五个标记");
        assert(await dots.evaluateAll(items=>items.every(dot=>{
          const {stroke,fill,strokeWidth}=getComputedStyle(dot);
          return stroke!=="none" && stroke!==fill && parseFloat(strokeWidth)>0;
        })),"采样点要有可见边线，不能在曲线上留下假断点");
      }
      if (item.kind==="pie" || item.kind==="ring") {
        const shares = figure.locator(".circular-legend .circular-share");
        assert.deepEqual(await shares.allInnerTexts(),item.kind==="pie"?["50%","30%","20%"]:["60%","25%","15%"]);
        const hide = figure.locator(".circular-legend button").last();
        await hide.press("Enter");
        await figure.getByText(item.kind==="pie"?"62.5%":"70.6%",{exact:true}).waitFor();
        await hide.press("Enter");
        assert.equal(await hide.getAttribute("aria-pressed"),"true");
      }
      await read(figure,item);
      await save(figure,item,"interaction");
      await move("preview");
      const open = figure.getByRole("button",{name:"查看明细",exact:true});
      await open.click();
      const aside = page.locator(".resource-panel[data-figure]");
      const copy = aside.getByRole("figure",{name:item.title,exact:true});
      await copy.waitFor();
      assert.equal(await figure.count(),0,"右侧查看不能额外保留同一张活动图");
      result.preview=await auditPair(aside.locator(".preview-figure"),{figureCount:1,narrow:true});
      await save(copy,item,"preview");
      await aside.getByRole("button",{name:"关闭",exact:true}).click();
      await open.waitFor();
      assert(await open.evaluate(el=>document.activeElement===el));
      if (item.kind==="gantt") {
        await move("narrow");
        const bounds = await figure.locator(".diagram-viewport").evaluate(el => ({
          fit:el.scrollWidth<=el.clientWidth+1, ticks:[...el.querySelectorAll("[data-gantt-tick] text")]
            .map(t=>t.getBoundingClientRect().toJSON()).sort((a,b)=>a.x-b.x),
        }));
        assert(bounds.fit && bounds.ticks.length>=3 &&
          bounds.ticks.every((tick,i)=>i===0 || bounds.ticks[i-1].right<=tick.left+1),
          "10 天甘特图在窄窗要保留可读日期和实际日期比例");
      }
      result.status="pass";
      console.log("PASS", item.id, item.kind);
    } catch(error) {
      const aside = page.locator(".resource-panel[data-figure]");
      const close = aside.getByRole("button",{name:"关闭",exact:true});
      if (await close.isVisible()) await close.click().catch(()=>{});
      result.status="fail";
      result.error=String(error.message).slice(0,800);
      console.error("FAIL",item.id,item.kind,result.error);
    }
    if (evidence) fs.writeFileSync(path.join(evidence,group+".json"),JSON.stringify(results,null,2));
  }
  assert.deepEqual(results.filter(item=>item.status!=="pass").map(item=>item.id),[]);
}

module.exports = {runSoloCharts};
