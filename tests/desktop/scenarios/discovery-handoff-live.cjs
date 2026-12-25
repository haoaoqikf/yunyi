const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {openDiscoveries} = require("../support/discovery-view.cjs");
const {setTimeout:delay} = require("node:timers/promises");

async function discoveryHandoffLive(page, {request, calls, evidence}) {
  page.setDefaultTimeout(20000);
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const box = page.getByRole("textbox",{name:"消息"});
  const list = page.getByRole("region",{name:"发现列表",exact:true});
  const detail = page.getByRole("region",{name:"发现详情",exact:true});
  const read = async () => {
    const result = await request({version:1,kind:"request",id:randomUUID(),method:"timeline",params:{}});
    assert.equal(result.error,undefined);
    return result.result;
  };
  const [first, second] = (await read()).discovery.items;
  assert.equal(first.title,"合成发现甲");
  assert.equal(second.title,"合成发现乙");
  const row = list.getByRole("button",{name:"深入研究：合成发现甲",exact:true});
  await openDiscoveries(page);
  await row.click();
  await list.waitFor({state:"hidden"});
  assert.equal(await box.inputValue(),first.draft);
  assert.equal(calls.filter(call=>call.method==="chat.send").length,0);
  assert.equal((await read()).discovery.items.length,2);
  await box.clear();
  await page.setViewportSize({width:445,height:640});
  await openDiscoveries(page);
  await list.getByRole("button",{name:"查看发现：合成发现甲",exact:true}).click();
  await detail.getByRole("button",{name:"深入研究",exact:true}).click();
  await detail.waitFor({state:"hidden"});
  await list.waitFor({state:"hidden"});
  await page.waitForFunction(el=>el===document.activeElement,await box.elementHandle());
  assert.equal(await box.inputValue(),first.draft);
  assert.equal((await read()).discovery.items.length,2);
  if(evidence) {
    fs.mkdirSync(evidence,{recursive:true});
    await page.screenshot({path:path.join(evidence,"research-draft-445.png")});
  }
  await page.setViewportSize({width:1440,height:900});
  const edited=first.draft+" 请保持简洁。";
  await box.fill(edited);
  if(evidence) await page.screenshot({path:path.join(evidence,"research-draft-1440.png")});
  await box.press("Enter");
  let registered, pending;
  for(let i=0;i<120;i++) {
    const snapshot=await read();
    registered=snapshot.messages.find(message=>message.role==="用户"&&message.body===edited);
    if(registered && !snapshot.discovery.items.some(item=>item.id===first.id)) {
      assert(snapshot.discovery.items.some(item=>item.id===second.id));
      pending=registered.status;
      break;
    }
    await delay(150);
  }
  if (!registered || !pending) {
    const snapshot=await read();
    console.log("HANDOFF_DIAG", JSON.stringify({
      calls:calls.filter(call=>call.method!=="timeline").map(call=>({method:call.method,text:call.params?.text,discovery_id:call.params?.discovery_id})),
      messages:snapshot.messages.map(msg=>({role:msg.role,body:msg.body,status:msg.status})),
      input:await box.inputValue(), notice:await page.locator(".composer-notice").allTextContents(),
      retained:snapshot.discovery.items.map(item=>item.id)
    }));
  }
  assert(registered && pending,"发送后应登记消息并移除选定发现");
  console.log("DISCOVERY_HANDOFF registered_status="+pending);
  assert.equal(calls.filter(call=>call.method==="chat.send").at(-1).params.discovery_id,first.id);
  await page.locator('article[data-author="assistant"]').filter({hasText:"交接验证成功"}).last().waitFor({timeout:120000});
  const end=await read();
  assert(end.messages.some(message=>message.reply_to===registered.id&&message.status==="完成"&&message.body.includes("交接验证成功")));
  assert(!end.discovery.items.some(item=>item.id===first.id));
  await openDiscoveries(page);
  assert.equal(await row.count(),0);
  await list.getByRole("button",{name:"深入研究：合成发现乙",exact:true}).waitFor();
  if(evidence) await page.screenshot({path:path.join(evidence,"research-remaining.png")});
  console.log("PASS 真实模型：列表与详情交接、取消保留、编辑发送、仅处理选中发现");
}
module.exports={discoveryHandoffLive};
