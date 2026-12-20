const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

exports.cognitiveComposition = async(page) => {
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const send = async question => {
    const editor = page.getByRole("textbox", {name:"消息", exact:true});
    await editor.fill(question);
    await editor.press("Enter");
  };
  const size = (width,height)=>page.setViewportSize({width,height});
  await size(1440,900);
  await send("认知单元单图场景：用离线样例画出流程图并解释。");
  const result=page.getByRole("region",{name:"当前回答",exact:true});
  const unit=result.locator('[data-feature][data-figure-layout="lead"]');
  const diagram=unit.getByRole("figure",{name:"虚构知识库的执行回路"});
  const note=unit.getByText("复用降低重复操作，旧流程迁移时需补回历史记录。",{exact:true});
  await note.waitFor();
  await result.getByRole("heading",{name:"完整分析",exact:true}).waitFor();
  const anchor=diagram.locator('[data-diagram-node="reuse"]');
  await anchor.getByText("同一输入只需处理一次",{exact:true}).waitFor();
  await anchor.getByRole("button").focus();
  await page.keyboard.press("Enter");
  const impact=diagram.getByRole("region",{name:"后续影响",exact:true});
  await impact.getByText("同一输入只需处理一次",{exact:true}).waitFor();
  const original=await diagram.elementHandle();
  for (const [width,height] of [[1440,900],[1024,640],[445,475],[1440,900]]) {
    await size(width,height);
    await unit.evaluate(el=>{el.closest(".thread").scrollTop=0});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const box=await diagram.boundingBox();
    const text=await note.boundingBox();
    const frame=await unit.boundingBox();
    console.log("COGNITIVE_VIEWPORT",width,height,{box,text,frame});
    assert(box && text && frame && box.width > 250);
    assert.equal(await unit.evaluate(el=>el.scrollWidth-el.clientWidth <= 1), true);
    if (width >= 1024) assert(text.x >= box.x + box.width - 2, "place the short explanation to the right of the flow");
    else assert(text.y < box.y && Math.abs(box.x - text.x) < 3, "single semantic group in narrow reading order");
    assert(await original.evaluate(el=>el.isConnected));
    const dir=process.env.YUNYI_VISUAL_EVIDENCE;
    if (dir) {
      fs.mkdirSync(dir,{recursive:true});
      await page.screenshot({path:path.join(dir,`cognitive-${width}.png`),animations:"disabled"});
    }
  }
  await impact.getByText("同一输入只需处理一次",{exact:true}).waitFor();
  await send("通用挂图语义验收：说明虚构资料如何累积。");
  await result.getByText("通用路径的总判断。",{exact:true}).waitFor();
  await unit.getByText("自动保留本图语义。",{exact:true}).waitFor();
  await result.getByText("另见虚构例子的补充说明。",{exact:true}).waitFor();
  await send("认知单元无声明图：说明虚构资料如何累积。");
  const final=result.getByText("这段话没有引用图名。",{exact:true});
  await final.waitFor();
  assert.equal(await result.locator('[data-feature]').count(),0);
  await result.getByRole("figure",{name:"虚构知识库的执行回路"}).waitFor();
  console.log("PASS cognitive composition and preserved diagram identity/keyboard state");
};
