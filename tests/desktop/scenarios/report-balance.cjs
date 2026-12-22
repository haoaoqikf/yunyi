const assert = require("node:assert/strict");
const path = require("node:path");

const alive = tick => tick.evaluate(node=>node.isConnected);
const widths = [[1440,900],[1024,640],[445,475],[1440,900]];
async function measure(reply) {
  return reply.evaluate(el=>{
    const group=el.querySelector("[data-figure-companion]")||el.querySelector("[data-feature]");
    const box=n=>n?.getBoundingClientRect().toJSON();
    const note=group?.querySelector(".reply-card-narration");
    const figure=group?.querySelector(".reply-chart-slot");
    const tail=el.querySelector('[data-answer-region="analysis"]');
    const flows=[...el.querySelectorAll(".panel-diagram")];
    const layout=el.querySelector("[data-analysis-layout]")?.getAttribute("data-analysis-layout");
    return {group:box(group),note:box(note),figure:box(figure),tail:box(tail),
      chart:box(flows[0]),flows:flows.length, layout,
      headings:[...tail?.querySelectorAll("h2,h3")||[]].map(x=>({text:x.textContent, level:x.tagName, ...box(x)})),
      nodeCount:el.querySelectorAll("[data-diagram-node]").length,
      overflow:[group,tail].filter(Boolean).some(n=>{const r=n.getBoundingClientRect();return r.x<-2||r.right>innerWidth+2})};
  });
}
const settle = page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
async function shot(page,name) {
  if(process.env.YUNYI_BALANCE_SHOTS) await page.screenshot({path:path.join(process.env.YUNYI_BALANCE_SHOTS,name+".png"),animations:"disabled"});
}
const disjoint = (a,b) => a.right<=b.left+2 || b.right<=a.left+2 || a.bottom<=b.top+2 || b.bottom<=a.top+2;
const side = (a,b) => a.right<=b.left+2;
const approx = (a,b) => Math.abs(a-b)<4;
async function verifyGeometry(page,reply,mode) {
  const diagram=reply.locator(".panel-diagram");
  await diagram.waitFor();
  const chart=await diagram.elementHandle();
  const checks=[];
  for(const [width,height] of widths){
    await page.setViewportSize({width,height});
    await settle(page);
    const data=await measure(reply);
    checks.push({width,...data});
    assert(await alive(chart),"viewport adjustment must not remount chart");
    assert(!data.overflow, "horizontal overflow at "+width);
    assert.equal(data.flows,1);
    assert.equal(data.nodeCount,7);
    if(process.env.YUNYI_BALANCE_OBSERVE==="1") continue;
    assert(data.group && data.note && data.figure && disjoint(data.note,data.figure),JSON.stringify(data));
    if(mode==="caption") assert(!side(data.figure,data.note), "caption held empty sidebar");
    else if(width>=1440) assert(side(data.figure,data.note),"substantive explanation should use right column");
    else if(width<500) assert(!side(data.figure,data.note),"small windows must stack");
    if(mode==="cards"||mode==="shared"){
      assert.equal(data.layout,mode);
      assert(approx(data.group.left,data.tail.left) && approx(data.group.right,data.tail.right),"bottom and upper regions should align");
      const [a,b]=data.headings.filter(h=>h.level===(mode==="cards"?"H2":"H3"));
      assert(a.text.includes("常见")&&b.text.includes("应对"));
      assert(width>=1440 ? a.x<b.x && approx(a.y,b.y) : width<500 ? approx(a.x,b.x)&&a.y<b.y : true);
    }
    if(mode==="linear") assert(!data.layout||data.layout==="reading","continuous reasoning should not split as cards");
  }
  await reply.evaluate(e=>e.scrollIntoView({block:"start"})); await settle(page);
  await shot(page,mode+"-overview");
  if(mode==="cards"||mode==="shared"){
    await reply.locator('[data-answer-region="analysis"]').evaluate(e=>e.scrollIntoView({block:"end"})); await settle(page);
    await shot(page,mode+"-analysis");
  }
  console.log("BALANCE",JSON.stringify({mode,checks}));
}
exports.reportBalance=async page=>{
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  const region=page.getByRole("region",{name:"当前回答",exact:true});
  for(const mode of ["caption","cards","shared","linear"]){
    await page.setViewportSize({width:1440,height:900});
    await editor.fill("布局平衡夹具 "+mode+"：画一张流程图，并给一条解释。使用离线虚构样例。"); await editor.press("Enter");
    const reply=region.locator('article[data-status="完成"][data-author="assistant"]').filter({hasText:"隔离样例 "+mode+"："}).last();
    await reply.locator(".panel-diagram").waitFor({timeout:10000});
    await verifyGeometry(page,reply,mode);
  }
  console.log("PASS branch diagram short vs detailed, peer/shared analysis vs continuous prose");
};
exports.measure=measure;
exports.shot=shot;
exports.settle=settle;
