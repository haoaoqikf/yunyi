const assert = require("node:assert/strict");

exports.chapterPage = async page => {
  await page.setViewportSize({width:1707,height:950});
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill("整页客流验收：只用虚构材料分析客流变化，按主题分别画四张折线图，数据用离线样例，不联网。");
  await editor.press("Enter");
  const root = page.getByRole("region",{name:"当前回答",exact:true})
    .locator('article[data-status="完成"] .reply-result').filter({hasText:"客流观测样例。"}).last();
  const chapters = root.locator("[data-page-chapter]");
  await chapters.nth(3).waitFor({timeout:18000});
  assert.equal(await root.getAttribute("data-answer-page"),"fallback");
  assert.deepEqual(await chapters.locator("h2").allTextContents(),["到站量变化","换乘量变化","出站量变化","分站客流变化"]);
  const first = root.locator("figure").first();
  const handle = await first.elementHandle();
  let wideHeight;
  for (const [width,count] of [[1707,3],[1080,2],[445,1],[1707,3]]) {
    await page.setViewportSize({width,height:950});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const {cards,height,rail,overflow} = await root.evaluate(el=>{
      const bounds = n => n.getBoundingClientRect();
      return {
        height:bounds(el).height,rail:bounds(el).width,overflow:el.scrollWidth-el.clientWidth,
        cards:[...el.querySelectorAll("[data-page-chapter]")].map(n=>({
          top:bounds(n).top,left:bounds(n).left,width:bounds(n).width,
          plot:bounds(n.querySelector(".panel-chart")).width,
          bound:n.querySelector("h2").textContent.startsWith(n.querySelector("[data-chart-slot]").dataset.chartSlot)
            && n.querySelectorAll(".reply-figure-context").length===1 && n.querySelectorAll(".reply-card-takeaway").length===1,
        })),
      };
    });
    assert(overflow<=2 && cards.every(c=>c.bound),JSON.stringify(cards));
    assert.equal(cards.filter(c=>Math.abs(c.top-cards[0].top)<2).length,count);
    assert(cards[3].width>=rail-2 && cards[3].top>cards[2].top);
    assert(cards[0].plot/cards[0].width>0.7);
    assert(await handle.evaluate(n=>n.isConnected));
    if (!wideHeight) {
      wideHeight=height;
      await first.getByRole("button",{name:"图表选项"}).press("Enter");
      await page.getByRole("menuitemcheckbox",{name:"查看数据"}).press("Enter");
    }
    await first.getByRole("table").waitFor({timeout:4000});
    if (width===445) assert(height>wideHeight);
    console.log("PASS",width,count,"列，密集图独行，原图明细保持",Math.round(height));
  }
  for (const command of ["把到站量放宽","恢复图表布局"]) {
    await editor.fill(command);
    await editor.press("Enter");
    if (command.includes("放宽")) {
      await root.locator('[data-chart-slot="到站量"][data-figure-width="wide"]').waitFor({timeout:6000});
    } else {
      await chapters.nth(3).waitFor({timeout:6000});
      const boxes=await chapters.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));
      assert(Math.abs(boxes[0]-boxes[1])<2);
    }
    assert(await handle.evaluate(n=>n.isConnected && !!n.querySelector("table")));
  }
  console.log("PASS 手动放宽和重置后保留原图、明细和整页排布");
};
