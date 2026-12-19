const {expandFigure} = require("../support/figure-menu.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {auditPair} = require("../support/pair-audit.cjs");

async function verifyCircularLegend(figure, mode) {
  const page = figure.page();
  const entries = figure.locator(".circular-legend button");
  const entry = entries.last();
  const sample = () => entry.evaluate(button => {
    const label = button.querySelector("span");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    const rgb = value => {
      ctx.clearRect(0,0,1,1);
      ctx.fillStyle = "transparent";
      ctx.fillStyle = value;
      ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data];
    };
    const over = (color, background) => color.slice(0,3)
      .map((channel, i) => (channel*color[3]+background[i]*(255-color[3]))/255).concat(255);
    const layers = [];
    for (let node = label; node; node = node.parentElement) {
      const color = rgb(getComputedStyle(node).backgroundColor);
      if (color[3]) layers.push(color);
      if (color[3] === 255) break;
    }
    const base = layers.pop();
    if (base?.[3] !== 255) throw Error("图例未找到不透明底色");
    const background = layers.reduceRight((below, color) => over(color, below), base);
    const luma = color => color.slice(0,3).map(channel => channel/255)
      .map(v => v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
      .reduce((sum, v, i) => sum+v*[.2126,.7152,.0722][i],0);
    const a = luma(over(rgb(getComputedStyle(label).color), background));
    const b = luma(background);
    return {label:label.textContent, hovered:button.matches(":hover"), focus:button.matches(":focus-visible"),
      pressed:button.getAttribute("aria-pressed"), decoration:getComputedStyle(label).textDecorationLine,
      contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
  });
  await page.mouse.move(2,2);
  const idle = await sample();
  await entry.hover();
  const hover = await sample();
  await page.mouse.move(2,2);
  await entries.nth((await entries.count())-2).press("Tab");
  const focus = await sample();
  await page.keyboard.press("Enter");
  await entry.hover();
  const hiddenHover = await sample();
  await entry.press("Enter");
  await page.mouse.move(2,2);
  const states = {idle,hover,focus,hiddenHover};
  assert(!idle.hovered && hover.hovered && !focus.hovered && focus.focus &&
    hiddenHover.pressed === "false" && hiddenHover.decoration.includes("line-through"),
    `${mode} 须实测移开、悬停、键盘聚焦及隐藏：${JSON.stringify(states)}`);
  for (const [state, {contrast}] of Object.entries(states)) {
    assert(contrast >= 4.5, `${mode} ${state} 图例应可读：${JSON.stringify(states)}`);
  }
  return states;
}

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
  async function assertShortBarTicks(figure) {
    const ticks = ["周一", "周二", "周三", "周四", "周五"];
    const shown = await figure.locator(".plot svg text").allTextContents();
    assert.deepEqual(shown.filter(label => ticks.includes(label)), ticks,
      "只有五个短类别时，柱图应在每根柱下保留自己的日期");
  }
  async function read(figure,item) {
    const menu = figure.locator("button[aria-haspopup=menu]");
    await menu.press("ArrowDown");
    const isDiagram = item.type==="diagram";
    const button = figure.page().getByRole("menuitemcheckbox",{name:isDiagram?"查看文字结构":"查看数据",exact:true});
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
        const dense = ["heatmap","sankey","treemap","relation","flow"].includes(item.kind);
        const limit = dense ? viewport.wide.width*.94 : item.type==="diagram" ? 736 : 880;
        result[mode]=await auditPair(panel,{figureCount:1,narrow:mode==="narrow",expectedWidth:mode==="wide"?limit:390});
        if (mode==="wide") {
          const section = await panel.evaluate(el=>el.closest(".reply-section-figures").getBoundingClientRect().width);
          assert(Math.abs(section-limit)<4,`${item.kind} 宽窗卡片宽度 ${section}，预期约 ${limit}`);
        }
        if (["pie","ring"].includes(item.kind)) result[mode].legend = await verifyCircularLegend(figure, mode);
        if (item.kind === "bar") await assertShortBarTicks(figure);
        await save(figure,item,mode);
      }
      await move("wide");
      const structuralMarks = {
        flow: [[".flow-node[data-kind=decision]", 1]],
        architecture: [["[data-architecture-rail]", 3]],
        state: [["[data-state-band]", 1]],
        sequence: [["[data-sequence-tab]", 3], ["[data-sequence-origin]", 4]],
        gantt: [["[data-gantt-header]", 1]],
        er: [["[data-er-key]", 3]],
      };
      for (const [mark, count] of structuralMarks[item.kind] ?? []) {
        await figure.locator(mark).first().waitFor({state:"attached"});
        assert.equal(await figure.locator(mark).count(), count, `${item.kind} 的新标记保留实际结构数量`);
        assert(await figure.locator(mark).evaluateAll(nodes => nodes.every(el => {
          const style = getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden" &&
            (el.tagName.toLowerCase() !== "path" || style.stroke !== "none" && parseFloat(style.strokeWidth) > 0);
        })), `${item.kind} 标记具有实际可用的填充或描边`);
      }
      if (item.kind === "heatmap") {
        const legend = figure.getByRole("group",{name:"热力图图例"});
        await legend.getByText("— 无数据",{exact:true}).waitFor();
        const rail = legend.locator(".panel-heat-range");
        assert.notEqual(await rail.evaluate(el => getComputedStyle(el).borderTopStyle),"none");
        assert.match(await rail.locator("i").evaluate(el => getComputedStyle(el).backgroundImage),/^linear-gradient/);
      }
      if (item.kind === "pie") {
        await figure.locator(".circular-plot svg path[fill]:not([fill=none],[fill=transparent])").first().waitFor();
        assert(await figure.locator(".circular-plot svg path[fill]:not([fill=none],[fill=transparent])").evaluateAll(paths =>
          paths.every(path => parseFloat(getComputedStyle(path).strokeWidth) >= 2)), "扇区有清楚分界");
      }
      assert(await figure.evaluate(el => el.getAnimations({subtree:true}).every(a => a.playState!=="running")),
        "系统减少动效时图形不应有 CSS 动画正在播放");
      if (item.kind==="line") {
        const dots = figure.locator(".openui-line-chart-dot");
        assert.equal(await dots.count(),5,"五个真实观察点对应五个标记");
        assert(await dots.evaluateAll(items=>items.every(dot=>{
          const {stroke,fill,strokeWidth}=getComputedStyle(dot);
          return stroke!=="none" && stroke!==fill && parseFloat(strokeWidth)>0;
        })),"采样点要有可见边线，不能在曲线上留下假断点");
        assert.equal(await figure.locator("[data-line-endpoint]").count(),1);
        assert.notEqual(await dots.last().evaluate(el=>getComputedStyle(el).filter),"none","真实末点有单独反馈");
      }
      if (item.kind==="pie" || item.kind==="ring") {
        const shares = figure.locator(".circular-legend .circular-share");
        assert.deepEqual(await shares.allInnerTexts(),item.kind==="pie"?["50%","30%","20%"]:["60%","25%","15%"]);
        const center = figure.locator(".ring-focus");
        if (item.kind==="ring") {
          assert.equal(await center.getAttribute("aria-label"),"完成，占当前显示数据 60%");
          const featuredRow = figure.getByRole("button",{name:"完成",exact:true});
          assert.notEqual(await featuredRow.evaluate(el => getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)",
            "圆心的重点在图例找到同一项");
          assert.equal(await figure.locator(".circular-amount").count(),0,"原始百分比与份额完全一致时只显示一次");
        }
        const hide = figure.locator(".circular-legend button").last();
        await hide.press("Enter");
        if (item.kind==="ring") {
          await center.getByText("70.6%",{exact:true}).waitFor();
          assert.deepEqual(await figure.locator(".circular-amount").allTextContents(),["60 %","25 %","15 %"],
            "隐藏扇区后，原始百分比与可见份额不同时两者都保留");
        } else await figure.getByText("62.5%",{exact:true}).waitFor();
        await hide.press("Enter");
        assert.equal(await hide.getAttribute("aria-pressed"),"true");
      }
      await read(figure,item);
      await save(figure,item,"interaction");
      await move("preview");
      const open = figure.getByRole("button",{name:item.type==="diagram"?"图形选项":"图表选项",exact:true});
      await expandFigure(figure);
      const aside = page.locator(".resource-panel[data-figure]");
      const copy = aside.getByRole("figure",{name:item.title,exact:true});
      await copy.waitFor();
      assert.equal(await figure.count(),0,"主区展开不能额外保留同一张活动图");
      result.preview=await auditPair(aside.locator(".preview-figure"),{figureCount:1,narrow:true});
      if (["pie","ring"].includes(item.kind)) result.preview.legend = await verifyCircularLegend(copy, "preview");
      if (item.kind === "bar") await assertShortBarTicks(copy);
      await save(copy,item,"preview");
      await aside.getByRole("button",{name:"收起",exact:true}).click();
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
      const close = aside.getByRole("button",{name:"收起",exact:true});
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
