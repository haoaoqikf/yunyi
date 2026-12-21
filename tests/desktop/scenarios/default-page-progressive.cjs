const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

exports.progressivePage=async(page,data)=>{
  await page.setViewportSize({width:1600,height:900});
  const region=page.getByRole("region",{name:"当前回答",exact:true});
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill("默认整页流式样例：只用本轮虚构材料说明信息采样过程，不联网。");
  await editor.press("Enter");
  const article=region.locator('article[data-author=assistant]').filter({hasText:"先给可核对的阶段趋势。"}).last();
  await article.locator('[data-answer-page=model]').waitFor({timeout:12000});
  await article.locator(".reply-page-reserved").first().waitFor();
  const brief=article.getByText("先给可核对的阶段趋势。",{exact:true});
  const summaryHandle=await brief.elementHandle();
  assert.equal(await article.locator(".panel-chart").count(),0);
  const advance=n=>fs.writeFileSync(path.join(data,"default-page-"+n),"");
  advance(1);
  const chart=article.getByRole("figure",{name:"阶段趋势",exact:true});
  await chart.waitFor({timeout:8000});
  const handle=await chart.elementHandle();
  assert(await summaryHandle.evaluate(n=>n.isConnected));
  const menu=chart.getByRole("button",{name:"图表选项",exact:true});
  await menu.press("Enter");
  await page.getByRole("menuitemcheckbox",{name:"查看数据",exact:true}).press("Enter");
  await chart.getByRole("table").getByText("9",{exact:true}).waitFor();
  advance(2);
  await article.locator('xpath=self::article[@data-status="完成"]').waitFor();
  assert.equal(await article.locator('[data-answer-page]').getAttribute("data-answer-page"),"model");
  assert.equal(await article.locator(".reply-page-reserved").count(),0);
  assert(await handle.evaluate(n=>n.isConnected),"chart mount must survive the final answer");
  assert(await summaryHandle.evaluate(n=>n.isConnected),"visible summary must survive final fill");
  assert.deepEqual(await article.locator("h2").allTextContents(),["图旁解读","适用边界","后续工作"]);
  await chart.getByRole("table").getByText("9",{exact:true}).waitFor();
  // Start this independent answer again and stop after the graph becomes
  // readable but before the other declared blocks are sent.
  for (const n of [1,2]) fs.rmSync(path.join(data,"default-page-"+n),{force:true});
  await editor.fill("默认整页流式样例：只用本轮虚构材料说明信息采样过程，不联网。");
  await editor.press("Enter");
  const running=region.locator('article[data-author=assistant][data-status="生成中"]')
    .filter({hasText:"先给可核对的阶段趋势。"}).last();
  await running.locator(".reply-page-reserved").first().waitFor({timeout:12000});
  const id=await running.getAttribute("id");
  advance(1);
  await running.getByRole("figure",{name:"阶段趋势",exact:true}).waitFor({timeout:8000});
  await page.getByRole("button",{name:"停止",exact:true}).last().click();
  const interrupted=page.locator(`article[id="${id}"]:is([data-status="已停止"],[data-status="回答中断"])`);
  await interrupted.waitFor();
  await interrupted.getByRole("figure",{name:"阶段趋势",exact:true}).waitFor();
  assert.equal(await interrupted.locator(".reply-page-reserved").count(),0);
  assert.equal(await interrupted.getByText("先给可核对的阶段趋势。",{exact:true}).count(),1);
  assert.equal(await interrupted.locator("h2").count(),0);
  console.log("PASS 停止时保留已交付内容，未完成区域不留占位");
  console.log("PASS 整页在数据到达前预留仅声明的区域，图与正文增量填充保留首段、原图与已开明细");
};
