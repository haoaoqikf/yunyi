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
      return width > 2 && height > 2 && y >= top ? [{x,y,width,height,fill:node.getAttribute("fill")}] : [];
    }), top);
  }
  async function data(figure) {
    await figure.getByLabel("图表选项", {exact:true}).click();
    await figure.page().getByRole("menuitemcheckbox",{name:"数据",exact:true}).click();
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
    const figure = await before("专注时间",5);
    const columns = await geometry(figure);
    assert.equal(new Set(columns.map(item => item.fill)).size,2);
    assert.match(columns[4].fill,/^(?:#d86615|rgba?\(216, ?102, ?21(?:, ?1)?\))$/i);
    await figure.getByRole("status").getByText("周五",{exact:true}).waitFor();
    assert(columns[4].height > columns[0].height);
    await shot("B01-timeline",figure);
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
    await figure.locator(".plot svg").getByText("+4",{exact:true}).waitFor();
    await figure.locator(".plot svg").getByText("-4",{exact:true}).waitFor();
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
}
module.exports = {bars};
