const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

exports.controlled=async(page)=>{
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const completed=page.locator('article[data-author="assistant"][data-status="完成"]');
  for(const mode of ["新","旧"]){
    await page.setViewportSize({width:1920,height:1080});
    const previous=await completed.count()?await completed.last().getAttribute("id"):null;
    await editor.fill("跨端语义"+mode+"协议验收，离线虚构数据，不联网");
    await editor.press("Enter");
    await page.waitForFunction(id=>{const a=[...document.querySelectorAll('article[data-author="assistant"][data-status="完成"]')].at(-1);return !!a&&a.id!==id;},previous,{timeout:60000});
    const reply=completed.last();
    const graph=reply.locator(".reply-semantic-page");
    await graph.waitFor({timeout:10000});
    assert.equal(await graph.getAttribute("data-semantic-page"),mode==="新"?"model":"legacy");
    const units=graph.locator(":scope > [data-semantic-unit]");
    const ids=await units.evaluateAll(nodes=>nodes.map(el=>el.dataset.semanticUnit));
    assert(ids.length>=9, "seven distinct categories plus intro and evidence");
    const table=graph.locator(".full-sortable-table table").first();
    await table.waitFor();
    assert.equal(await table.locator("tbody tr").count(),7);
    const tableHandle=await table.elementHandle();
    const firstRow=table.locator("tbody tr").first();
    const firstValue=await firstRow.innerText();
    const header=table.getByRole("button",{name:/类型/}).first();
    if(await header.count())await header.click();
    const rowsAfterSort=await table.locator("tbody tr").allTextContents();
    for(const [width,height] of [[1920,1080],[1024,640],[800,1000],[390,844],[1920,1080]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
      await graph.evaluate(el=>el.closest(".thread").scrollTop=0);
      const geometry=await units.evaluateAll(nodes=>nodes.map(el=>({id:el.dataset.semanticUnit,row:el.dataset.semanticRow,span:el.dataset.semanticSpan,...el.getBoundingClientRect().toJSON()})));
      assert.deepEqual(geometry.map(i=>i.id),ids);
      assert.equal(await table.locator("tbody tr").count(),7);
      assert.deepEqual(await table.locator("tbody tr").allTextContents(),rowsAfterSort);
      assert(await tableHandle.evaluate(el=>el.isConnected));
      if(width===390){
        const records=graph.locator(".sortable-table-records ol > li");
        await records.first().waitFor();
        assert.equal(await records.count(),7);
        const expected=await table.locator("tbody tr td:first-child").allTextContents();
        const titles=await records.locator(".disclosure-trigger").allTextContents();
        for(let i=0;i<expected.length;i++)assert(titles[i].includes(expected[i]),"mobile record order matches sorted table");
      }
      assert(await graph.evaluate(el=>el.scrollWidth-el.clientWidth<=3));
      if(width===1920)assert(geometry.some(u=>Number(u.span)<12),"desktop should compose peer units across original region boundaries");
      if(width===390)assert(geometry.every(u=>u.span==="12"),"phone should preserve reading order");
      console.log("SEMANTIC",mode,width,await graph.getAttribute("data-semantic-strategy"),geometry.map(g=>[g.id,g.row,g.span,Math.round(g.width),Math.round(g.height)]),firstValue);
      if(process.env.YUNYI_VISUAL_EVIDENCE && [1920,1024,390].includes(width)){
        fs.mkdirSync(process.env.YUNYI_VISUAL_EVIDENCE,{recursive:true});
        await page.screenshot({path:path.join(process.env.YUNYI_VISUAL_EVIDENCE,`语义-${mode}-${width}.png`)});
      }
    }
    // Restore the same persisted source in a newly loaded presentation at a
    // different width, independent of transient local sort state.
    await page.setViewportSize({width:390,height:844});
    await page.reload();
    await page.getByText("本地核心已连接",{exact:true}).waitFor();
    const restored=completed.last().locator(".reply-semantic-page");
    await restored.waitFor({timeout:15000});
    assert.deepEqual(await restored.locator(":scope > [data-semantic-unit]").evaluateAll(nodes=>nodes.map(el=>el.dataset.semanticUnit)),ids);
    await restored.locator(".full-sortable-table tbody tr").first().waitFor({state:"attached"});
    assert.equal(await restored.locator(".full-sortable-table tbody tr").count(),7);
  }
  await page.setViewportSize({width:1920,height:1080});
  const before=await completed.last().getAttribute("id");
  await editor.fill("跨端语义图协议验收，离线虚构数据，不联网");
  await editor.press("Enter");
  await page.waitForFunction(id=>{const a=[...document.querySelectorAll('article[data-author="assistant"][data-status="完成"]')].at(-1);return !!a&&a.id!==id;},before,{timeout:45000});
  const pair=completed.last().locator('[data-semantic-unit="chart-explanation"]');
  const figure=pair.getByRole("figure");
  await figure.waitFor();
  await pair.locator('[data-page-block="t1"]').waitFor();
  await pair.locator('xpath=self::*[@data-main-fit="true"]').waitFor();
  const host=await figure.elementHandle();
  await page.setViewportSize({width:390,height:844});
  await pair.locator('xpath=self::*[@data-main-fit="false"]').waitFor();
  assert(await host.evaluate(el=>el.isConnected));
  await page.setViewportSize({width:1920,height:1080});
  await pair.locator('xpath=self::*[@data-main-fit="true"]').waitFor();
  assert(await host.evaluate(el=>el.isConnected));
  console.log("PASS 图文认知单元宽屏并排，手机顺读，原图不重挂");
  console.log("PASS 同一语义图跨窗口、旧协议拆分、完整表格及排序状态保留");
};
