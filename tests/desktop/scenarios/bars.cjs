const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function bars(page) {
  page.setDefaultTimeout(12000);
  await page.setViewportSize({width: 1440, height: 960});
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  await page.getByText("本地核心已连接", {exact:true}).waitFor();
  const editor = page.getByRole("textbox", {name:"消息", exact:true});
  const evidence = process.env.YUNYI_BAR_EVIDENCE;
  async function open(title) {
    await editor.fill("画一个柱状图展示：" + title);
    await editor.press("Enter");
    const figure = page.getByRole("figure", {name:title, exact:true}).last();
    await figure.waitFor();
    return figure;
  }
  function marks(figure) {
    return figure.locator(".plot svg path[fill]:not([fill=none]):not([fill=transparent])");
  }
  async function geometry(figure, top = 0) {
    return marks(figure).evaluateAll((nodes, top) => nodes.flatMap(node => {
      const {x,y,width,height} = node.getBBox();
      const raw = node.getAttribute("fill");
      const gradient = /^url\(#([^)]*)\)$/.exec(raw ?? "");
      const stops = gradient ? [...node.ownerSVGElement.querySelectorAll("linearGradient")]
        .find(item => item.id === gradient[1])?.querySelectorAll("stop") : null;
      const fill = stops?.[stops.length-1]?.getAttribute("stop-color") ?? raw;
      const highlight = stops?.[0]?.getAttribute("stop-color");
      return width > 2 && height > 2 && y >= top ? [{x,y,width,height,fill,highlight,gradient:!!gradient}] : [];
    }), top);
  }
  async function data(figure) {
    await figure.getByLabel("图表选项", {exact:true}).click();
    await figure.page().getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).click();
    return figure.getByRole("table",{name:"图表数据"});
  }
  async function before(title, count, legend = false) {
    const figure = await open(title);
    await figure.locator(".plot svg").waitFor();
    await figure.locator(".plot svg text").first().waitFor();
    assert.equal((await geometry(figure, legend ? 30 : 0)).length, count, title);
    assert.equal(await figure.getByRole("button", {name:/^(日|周|月|年|排序)$/}).count(), 0);
    return figure;
  }
  async function shot(id, figure) {
    if (evidence) {
      fs.mkdirSync(evidence,{recursive:true});
      await figure.screenshot({path:path.join(evidence,id+".png"),animations:"disabled"});
    }
    console.log("PASS", id);
  }
  {
    const labels = ["华东地区线上零售渠道", "华北地区线下门店渠道", "西南地区企业团购渠道",
      "华南地区跨境电商渠道", "东北地区社区配送渠道", "西北地区合作伙伴渠道"];
    const values = [12, 18, 22, 15, 9, 13];
    const expected = ["华东", "华北", "西南"];
    async function audit(figure, labels, id, {wrapped = false} = {}) {
      const svg = figure.locator(".plot svg");
      await svg.locator("text").first().waitFor();
      const plot = await figure.locator(".plot").elementHandle();
      try {
        // ECharts SVG may either split wrapped rows into several <text>
        // elements or use <tspan>s within one. Associate pieces by bar center.
        const snapshot = await figure.page().waitForFunction(({plot,labels})=>{
          const view = plot.querySelector("svg");
          if (!view) return false;
          const svg = view.getBoundingClientRect();
          const bars = [...view.querySelectorAll("path[fill]:not([fill=none]):not([fill=transparent])")].filter(node => {
            const {width,height} = node.getBBox();
            return width > 2 && height > 2;
          });
          if (Math.abs(svg.width - plot.clientWidth) > 1 || bars.length !== labels.length) return false;
          const rows = bars.map(bar=>bar.getBoundingClientRect().toJSON()).sort((a,b)=>a.y-b.y);
          const centers = rows.map(row=>row.y+row.height/2);
          const pieces = rows.map(()=>[]);
          for (const node of view.querySelectorAll("text")) {
            const text = node.textContent.replace(/\s+/g,"");
            const box = node.getBoundingClientRect().toJSON();
            if (!text || box.right > rows[0].left-2 || box.width===0 || box.height===0) continue;
            const y = box.y+box.height/2;
            const index = centers.reduce((best,c,index)=>Math.abs(y-c)<Math.abs(y-centers[best])?index:best,0);
            pieces[index].push({...box,text});
          }
          const ticks = pieces.map(items=>items.sort((a,b)=>a.y-b.y || a.x-b.x));
          const actual = ticks.map(items=>items.map(item=>item.text).join(""));
          return labels.every((label,i)=>label===actual[i])
            ? {viewWidth:svg.width, viewLeft:svg.left, rows,ticks,actual,
               wrapped:ticks.some(parts=>parts.length>1 || parts.some(p=>p.height>22))} : false;
        }, {plot,labels});
        const {viewWidth,viewLeft,rows,ticks,actual,wrapped:didWrap} = await snapshot.jsonValue();
        if (wrapped) assert(didWrap, "超出标签列宽的类别应显示在两行");
        const widest = Math.max(...rows.map(bar=>bar.width));
        assert.deepEqual(actual,labels);
        assert(widest>=Math.max(90,viewWidth*.42),"让绘图区保留足够宽度");
        assert(ticks.every((parts,i)=>parts.every(t=>t.left>=viewLeft-1) &&
          (i===0 || ticks[i-1].at(-1).bottom<=parts[0].top+1)), "类别标签在轴区且各行不重叠");
        console.log("BAR_LAYOUT",JSON.stringify({id,width:viewWidth,ticks:ticks.length,widest}));
        await shot(id,figure);
      } finally {
        await plot.dispose();
      }
    }
    await page.setViewportSize({width:1024,height:640});
    const figure = await before("六个地区的渠道表现",6);
    const feature = figure.locator("xpath=ancestor::*[@data-feature][1]");
    const prose = feature.locator(".reply-figure-explanation");
    const wide = await Promise.all([prose.boundingBox(),figure.boundingBox()]);
    assert(wide.every(Boolean) && wide[0].x+wide[0].width<wide[1].x, "空间充裕的图文卡保持并排");
    await audit(figure,labels,"B-long-1024-inline");
    // 1024px window does not imply a wide card. Reproduce the narrower
    // reading lane reported on Windows without depending on OS chrome.
    await feature.evaluate(node=>node.style.maxInlineSize="528px");
    const tight = await Promise.all([feature.boundingBox(),prose.boundingBox(),figure.boundingBox()]);
    assert(tight.every(Boolean) && Math.abs(tight[0].width-528)<=1 &&
      tight[2].y>=tight[1].y+tight[1].height-1, "528px 图文卡须先文后图");
    await audit(figure,labels,"B-long-528-card");
    await feature.evaluate(node=>node.style.removeProperty("max-inline-size"));
    await page.setViewportSize({width:445,height:475});
    await audit(figure,labels,"B-long-445-inline");
    const menu = figure.getByRole("button",{name:"图表选项",exact:true});
    await menu.waitFor();
    await menu.press("Enter");
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
    const table = figure.getByRole("table",{name:"图表数据"});
    await table.waitFor();
    const rows = table.getByRole("row");
    assert.equal(await rows.count(),7);
    for (const [index,label] of labels.entries()) {
      const row = rows.nth(index+1);
      assert.match(await row.innerText(),new RegExp(label+"\\s+"+values[index]));
    }
    await table.getByRole("button",{name:/选择 西南地区企业团购渠道/}).press("Enter");
    await figure.getByRole("status",{name:/已选：.*西南地区企业团购渠道/}).waitFor();
    const originalFigure = await figure.elementHandle();
    await editor.fill("展开这张图");
    await editor.press("Enter");
    await page.locator("[data-figure-width=wide] figure").waitFor();
    assert(await originalFigure.evaluate(el=>el.isConnected && el.querySelector("table")?.textContent.includes("西南地区企业团购渠道")));
    assert.equal(await page.locator("aside.resource-panel:visible").count(),0);
    await audit(figure,labels,"B-long-445-wide");
    await page.setViewportSize({width:1024,height:640});
    await audit(figure,labels,"B-long-1024-wide");
    await page.setViewportSize({width:1440,height:960});
    await audit(figure,labels,"B-long-1440-wide");
    await page.setViewportSize({width:445,height:475});
    const short = await before("短类别渠道表现",3);
    await audit(short,expected,"B-short-445-inline");
    const wrap = await before("可换行渠道表现",3);
    await audit(wrap,["华东地区大型商场线上零售渠道", "华北地区社区综合线下门店渠道", "西南地区跨城市企业团购服务渠道"],
      "B-wrapped-445-inline",{wrapped:true});
    await page.setViewportSize({width:1440,height:960});
  }
  {
    const figure = await before("专注时间",5);
    const columns = await geometry(figure);
    assert.equal(new Set(columns.map(item => item.fill)).size,2);
    assert.match(columns[4].fill,/^(?:#d86615|rgba?\(216, ?102, ?21(?:, ?1)?\))$/i);
    await figure.getByRole("status").getByText("周五",{exact:true}).waitFor();
    assert(columns[4].height > columns[0].height);
    assert(columns[4].gradient && columns[4].highlight !== columns[4].fill,
      "主柱保留语义主色，高光在柱体内且不改变轮廓");
    const expand = figure.getByRole("button",{name:"展开图表",exact:true});
    const options = figure.getByRole("button",{name:"图表选项",exact:true});
    const measure = async () => {
      const right = await options.boundingBox(), card = await figure.boundingBox();
      assert(right && card && await expand.count() === 0, "图表没有常驻展开按钮");
      assert(right.width >= 36 && right.height >= 36);
      assert(card.x+card.width-right.x-right.width >= 7, "按钮内收到卡片边缘以内");
    };
    await measure();
    await shot("B01-timeline",figure);
    await options.hover();
    await page.getByRole("tooltip",{name:"图表选项",exact:true}).waitFor();
    await options.press("Enter");
    assert.equal(await page.getByRole("menuitem",{name:"展开图表",exact:true}).count(),0);
    await page.keyboard.press("Escape");
    const preview = page.locator("aside.resource-panel");
    await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
    await options.press("Enter");
    await page.getByRole("menuitem",{name:"复制数据",exact:true}).press("Enter");
    await figure.getByText("已复制数据",{exact:true}).waitFor();
    const grid = await page.evaluate(()=>navigator.clipboard.readText());
    assert(grid.includes("周五\t6"),"复制的是表格原值");
    assert(!grid.includes("展开图表"));
    assert.match(await figure.getByRole("status").innerText(), /周五.*6/s);
    await options.press("Enter");
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
    await figure.getByRole("cell",{name:"周五",exact:true}).waitFor();
    const graph = await figure.elementHandle();
    const composer = page.getByRole("textbox",{name:"消息",exact:true});
    await composer.fill("展开这张图");
    await composer.press("Enter");
    await page.locator('[data-chart-slot="专注时间"][data-figure-width="wide"]').waitFor();
    assert(await graph.evaluate(el=>el.isConnected && el.querySelector("table")?.textContent.includes("周五")));
    assert.equal(await preview.count(),0,"当前图原位放宽，不创建独立面板");
    await page.setViewportSize({width:390,height:845});
    await measure();
    await page.setViewportSize({width:1440,height:960});
    console.log("PASS chart header: one menu, current figure widens inline with data, narrow inset");
  }
  {
    const figure = await before("项目投入",3);
    const ranks = (await geometry(figure)).sort((a,b)=>a.y-b.y);
    assert(ranks[0].width > ranks[1].width && ranks[1].width > ranks[2].width);
    const table = await data(figure);
    await table.getByRole("row",{name:/产品研究与需求优先级梳理.*6/}).waitFor();
    await shot("B02-ranking",figure);
  }
  {
    const figure = await before("交付对比",6,true);
    const columns = await geometry(figure,30);
    assert.equal(new Set(columns.map(item=>item.fill)).size,2);
    assert.equal(new Set(columns.map(item=>item.x)).size,6);
    await figure.locator(".plot svg").getByText("计划", {exact:true}).waitFor();
    await shot("B03-grouped",figure);
  }
  {
    const figure = await before("任务构成",6,true);
    const columns = await geometry(figure,30);
    assert.equal(new Set(columns.map(item=>item.x)).size,3);
    for (const x of new Set(columns.map(item=>item.x))) {
      const [top,bottom] = columns.filter(item=>item.x === x).sort((a,b)=>a.y-b.y);
      assert(Math.abs(top.y+top.height-bottom.y)<1);
    }
    await shot("B04-stacked",figure);
  }
  {
    const figure = await before("预算增减",4);
    const [first, second, third, fourth] = (await geometry(figure)).sort((a,b)=>a.x-b.x);
    assert(Math.abs(first.y+first.height-second.y)<1 && Math.abs(third.y+third.height-fourth.y)<1);
    await figure.locator(".plot svg").getByText("+4",{exact:true}).first().waitFor();
    await figure.locator(".plot svg").getByText("-4",{exact:true}).first().waitFor();
    await shot("B05-signed",figure);
  }
  {
    await page.setViewportSize({width:390,height:845});
    await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
    const figure = await before("月度到访",12);
    assert(await figure.evaluate(node => node.scrollWidth <= node.clientWidth+1));
    const ticks = await figure.locator(".plot svg text").evaluateAll(labels => labels
      .filter(label=>/^\d+月$/.test(label.textContent)).map(label=>label.getBoundingClientRect().toJSON()).sort((a,b)=>a.x-b.x));
    assert(ticks.length > 2 && ticks.every((tick,i)=>i===0 || ticks[i-1].right <= tick.left+1));
    await shot("B06-dense-narrow",figure);
    const table = await data(figure);
    assert.equal(await table.getByRole("row").count(),13);
    await page.setViewportSize({width:1440,height:960});
    await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  }
  {
    const figure = await before("采样完成数",2);
    await figure.getByText("— 表示缺失数据，不是 0。",{exact:true}).waitFor();
    const table = await data(figure);
    await table.getByRole("row",{name:"二 0",exact:true}).waitFor();
    await table.getByRole("row",{name:"三 —",exact:true}).waitFor();
    await shot("B07-zero-missing",figure);
  }
  {
    const figure = await before("专注记录",3);
    const third = await marks(figure).evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON())
      .filter(item=>item.width>2 && item.height>2).sort((a,b)=>a.x-b.x)[2]);
    await figure.scrollIntoViewIfNeeded();
    // Obtain the hit point after scrolling the conversation container.
    const hit = await marks(figure).last().boundingBox();
    assert(third && hit);
    await page.mouse.click(hit.x+hit.width/2,hit.y+hit.height/2);
    await figure.getByRole("status",{name:/已选：专注.*周三.*4 小时/}).waitFor();
    const table = await data(figure);
    await table.getByRole("button",{name:/选择 周三/ ,pressed:true}).waitFor();
    const second = table.getByRole("button",{name:/选择 周二/});
    await second.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert(await second.evaluate(button=>button.matches(":focus-visible")));
    await second.press("Enter");
    await table.getByRole("button",{name:/选择 周二/,pressed:true}).waitFor();
    await figure.getByRole("status",{name:/已选：专注.*周二.*6 小时/}).waitFor();
    assert.equal(new Set((await geometry(figure)).map(item=>item.fill)).size,2);
    await shot("B08-selection",figure);
  }
  {
    const figure = await open("暂无观测");
    await figure.getByRole("status").getByText("暂无可绘制的数据",{exact:true}).waitFor();
    assert.equal(await figure.locator(".plot").count(),0);
    await shot("B07-empty",figure);
  }
  {
    const chart = await before("各仓发货量",4);
    const columns = await geometry(chart);
    assert.deepEqual([...new Set(columns.map(item=>item.fill.toLowerCase()))].sort(),["rgb(206, 197, 247)","rgb(97, 85, 184)"]);
    await chart.getByText("东区",{exact:true}).first().waitFor();
    await shot("V2-bar",chart);
    await editor.fill("画一个饼图展示维修支出构成");
    await editor.press("Enter");
    const pie = page.getByRole("figure",{name:"维修支出构成",exact:true});
    await pie.locator(".circular-plot svg").first().waitFor();
    const details = pie.locator(".circular-details");
    assert.deepEqual(await details.locator(".circular-amount").allTextContents(),["18 万元","12 万元","6 万元"]);
    assert.deepEqual(await details.locator(".circular-share").allTextContents(),["50%","33.3%","16.7%"]);
    assert.deepEqual(await details.locator("i").evaluateAll(dots=>dots.map(dot=>dot.style.backgroundColor)),
      ["rgb(120, 104, 222)","rgb(121, 205, 173)","rgb(246, 184, 135)"]);
    const wedges = pie.locator('.circular-plot svg path[fill]:not([fill="transparent"], [fill="none"])');
    await wedges.nth(2).waitFor();
    assert.deepEqual((await wedges.evaluateAll(paths=>paths.map(path=>getComputedStyle(path).fill))).sort(),
      ["rgb(120, 104, 222)","rgb(121, 205, 173)","rgb(246, 184, 135)"].sort());
    const ringWidth = await pie.evaluate(el => {
      const style = getComputedStyle(el);
      return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    const plotBox = await pie.locator(".circular-plot").boundingBox();
    const detailsBox = await details.boundingBox();
    if (ringWidth >= 480) assert(detailsBox.x > plotBox.x);
    else assert(detailsBox.y >= plotBox.y + plotBox.height - 1,
      "在较窄的图文卡中，即使是宽窗，饼图明细也按组件实际宽度纵排");
    await shot("V2-pie",pie);
    await page.setViewportSize({width:390,height:845});
    await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
    assert((await details.boundingBox()).y >= (await pie.locator(".circular-plot").boundingBox()).y + (await pie.locator(".circular-plot").boundingBox()).height);
    await shot("V2-pie-dark-narrow",pie);
    await page.setViewportSize({width:1440,height:960});
    await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
    await editor.fill("画一个流程图：工单分派");
    await editor.press("Enter");
    const flow = page.getByRole("figure",{name:"工单分派流程",exact:true});
    await flow.locator('[data-flow-layout="lanes"]').waitFor();
    assert.equal(await flow.locator(".flow-node-icon").count(),4);
    const centerOf = async id => {
      const box = await flow.locator(`[data-diagram-node="${id}"]`).boundingBox();
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    };
    const [start,check,dispatch,fill] = await Promise.all(["submit","check","dispatch","fill"].map(centerOf));
    assert(Math.abs(start.x-check.x)<1 && Math.abs(dispatch.x-check.x)<1 && fill.x>check.x && Math.abs(fill.y-check.y)<1);

    await flow.locator('[data-diagram-edge="fill/check"].flow-link-return').waitFor({state:"attached"});
    await shot("V2-flow",flow);
  }

}
module.exports = {bars};
