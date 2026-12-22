const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

exports.viewportFocus = async (page) => {
  const baseline = process.env.YUNYI_VIEWPORT_BASELINE === "1";
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const reply = page.getByRole("region",{name:"当前回答",exact:true});
  const scene = reply.locator('[data-layout-skeleton="focus"]');
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.setViewportSize({width:1440,height:900});
  await editor.fill("首屏利润样例验证：只读离线演示数据，画三张折线图。");
  await editor.press("Enter");
  const main = scene.getByRole("figure",{name:"净利润",exact:true});
  const first = scene.getByRole("figure",{name:"现金流",exact:true});
  await scene.getByRole("figure",{name:"营收",exact:true}).waitFor();
  await reply.locator('article[data-author="assistant"][data-status="完成"]').filter({has:page.locator('[data-layout-skeleton="focus"]')}).waitFor();

  const notice = page.getByRole("button",{name:"关闭发现提示",exact:true});
  if (await notice.waitFor({timeout:1800}).then(()=>true).catch(()=>false)) {
    await notice.click();
    await notice.waitFor({state:"hidden"});
  }
  const read = () => scene.evaluate(el=>{
    const r = n => {
      const b=n.getBoundingClientRect();
      return {top:b.top,bottom:b.bottom,left:b.left,right:b.right,width:b.width,height:b.height};
    };
    const slot = name => el.querySelector(`[data-chart-slot="${name}"]`);
    return { main:r(slot("净利润")), plot:r(slot("净利润").querySelector(".plot, .common-chart, .annual-plot")), 
      support:r(slot("现金流")), next:r(slot("营收")), composer:r(document.querySelector(".composer")),
      overflow:el.scrollWidth-el.clientWidth };
  });
  const sizes = [[1440,900],[1024,640],[445,475]];
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await scene.evaluate(el => { const s=el.closest(".thread"); if (s) s.scrollTop=0; });
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const b = await read();
    console.log("FOCUS_VIEWPORT",width,height,JSON.stringify(b));
    if (!baseline) {
      assert(b.overflow <= 1, "the scene must not scroll horizontally");
      assert(b.plot.width >= 240, "readable plot");
      assert(b.plot.bottom <= b.composer.top + 1 || width===445, "the main plot fits above the composer");
      if (width===1440) {
        assert(b.support.left > b.main.left + b.main.width*.8);
        assert(b.support.bottom <= b.composer.top + 1,"one complete supporting chart fits");
        assert(b.next.top >= b.support.bottom-1, "secondary chart starts on the next row");
      }
      if (width===1024) {
        await scene.getByText("19 亿元",{exact:true}).waitFor();
        assert(b.support.top >= b.main.bottom-1, "complete supporting chart has moved down");
      }
      if (width===445) assert(Math.abs(b.main.left-b.support.left)<2);
    }
    const dir = process.env.YUNYI_VISUAL_EVIDENCE;
    if (dir) {
      fs.mkdirSync(dir,{recursive:true});
      await page.screenshot({path:path.join(dir,`${width}.png`),animations:"disabled"});
    }
  }
  if (!baseline) {
    await page.setViewportSize({width:1440,height:900});
    await first.getByRole("button",{name:"图表选项",exact:true}).press("Enter");
    await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
    const cell = first.getByRole("table").getByText("19",{exact:true}).first();
    await cell.waitFor();
    const original = await first.elementHandle();
    await page.setViewportSize({width:1440,height:640});
    await scene.getByText("19 亿元",{exact:true}).waitFor();
    await cell.waitFor();
    await page.setViewportSize({width:1440,height:900});
    await scene.getByText("19 亿元",{exact:true}).waitFor({state:"hidden"});
    await cell.waitFor();
    await page.setViewportSize({width:1024,height:640});
    await cell.waitFor();
    assert(await first.evaluate((el,previous)=>el===previous && previous.isConnected,original));
    await editor.fill("放大现金流");
    await editor.press("Enter");
    await scene.locator('[data-chart-slot="现金流"][data-figure-width="wide"]').waitFor();
    await cell.waitFor();
    await editor.fill("恢复图表布局");
    await editor.press("Enter");
    await scene.locator('[data-chart-slot="现金流"][data-figure-width="wide"]').waitFor({state:"detached"});
    await cell.waitFor();
    assert(await main.getByRole("button",{name:"图表选项",exact:true}).isVisible());
    await original.dispose();
  }
  console.log("PASS focus viewport",baseline ? "baseline" : "current");
};
