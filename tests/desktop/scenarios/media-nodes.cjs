const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const fs = require("node:fs");
const path = require("node:path");
// Synthetic raster, no network or external asset. A small geometric factory.
function samplePng() {
  const w=640,h=360,bytes=Buffer.alloc((w*3+1)*h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    let rgb=[218+Math.floor(y/25),232+Math.floor(y/30),244];
    if(y>260) rgb=[173,200,210];
    if(x>70&&x<570&&y>122+Math.floor((x-70)/100)%2*43&&y<275) rgb=[105,142,177];
    if(x>470&&x<500&&y>48&&y<190) rgb=[80,105,134];
    if(y>190&&y<230&&x>95&&x<540&&(x-95)%80<39) rgb=[222,238,246];
    if(x>294&&x<348&&y>230&&y<276) rgb=[64,92,126];
    const i=y*(w*3+1)+1+3*x;bytes.set(rgb,i);
  }
  const chunk=(name,data)=>{
    const type=Buffer.from(name), raw=Buffer.concat([type,data]),out=Buffer.alloc(raw.length+8);
    let crc=-1;for(const b of raw){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    out.writeUInt32BE(data.length,0);raw.copy(out,4);out.writeUInt32BE((crc^(-1))>>>0,out.length-4);return out;
  };
  const header=Buffer.alloc(13);header.writeUInt32BE(w,0);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",zlib.deflateSync(bytes)),chunk("IEND",Buffer.alloc(0))]);
}
async function send(page,prompt,timeout=25000) {
  const editor=page.getByRole("textbox",{name:"消息",exact:true});
  await editor.fill(prompt);
  await page.getByRole("button",{name:"发送",exact:true}).click();
  const reply=page.getByRole("region",{name:"当前回答",exact:true}).locator('article[data-author="assistant"][data-status="完成"]').last();
  await reply.waitFor({timeout});return reply;
}
async function capture(page,name) {
  if(process.env.YUNYI_MEDIA_EVIDENCE) await page.screenshot({path:path.join(process.env.YUNYI_MEDIA_EVIDENCE,name+".png"),animations:"disabled"});
}
async function inspect(page,reply,controlled) {
  const figure=reply.locator(".panel-content-image").first();
  const image=figure.locator("img");
  await image.waitFor({timeout:15000});
  assert(await image.evaluate(n=>n.complete && n.naturalWidth>0));
  assert.equal(await reply.locator(".message-resources img").count(),0);
  const icon=reply.locator(".panel-content-icon").first();
  await icon.waitFor();
  if(controlled) {
    assert.equal(await icon.getAttribute("data-icon-name"),"factory");
    assert.equal(await icon.getAttribute("aria-label"),"生产");
    assert.equal(await reply.locator('[data-icon-edge="start"]').count(),1);
    await reply.getByRole("figure",{name:"样例产量"}).waitFor();
    assert.equal(await reply.getByText("缺失图片（图片暂不可用）").count(),1);
  }
  for(const theme of ["light","dark"]){
    await page.emulateMedia({colorScheme:theme,reducedMotion:"reduce"});
    for(const [width,height] of [[1440,900],[1024,640],[445,740]]){
      await page.setViewportSize({width,height});
      await reply.evaluate(n=>n.scrollIntoView({block:"start"}));
      const geom=await figure.evaluate(el=>({overflow:el.scrollWidth-el.clientWidth,width:el.getBoundingClientRect().width}));
      assert(geom.width>0 && geom.overflow<=2,JSON.stringify(geom));
      if(width===1440 || width===445) await capture(page,`${controlled?"隔离":"真实模型"}-${theme}-${width}`);
    }
  }
  assert(await image.isVisible());
  console.log("PASS 原生图片和图标递归组合、同资源不重复、明暗宽窄窗");
}
exports.controlled=async page=>{
  await page.setViewportSize({width:1440,height:900});
  await page.locator('input[type=file][accept*="image"]').setInputFiles({name:"factory-sample.png",mimeType:"image/png",buffer:samplePng()});
  await page.locator(".attachment-draft img").waitFor();
  const reply=await send(page,"原生媒体组合验收：请将本轮图片和图标以及标题、正文组合成一张原生卡片，不联网。");
  await inspect(page,reply,true);
  await reply.locator(".panel-content-image button.inline-image").first().press("Enter");
  const preview = page.getByRole("complementary",{name:"factory-sample.png 资源面板",exact:true});
  await preview.getByRole("img").waitFor();
  await preview.getByRole("button",{name:"收起",exact:true}).click();
  await preview.waitFor({state:"hidden"});
  await reply.locator(".panel-content-image img").first().waitFor();
  await page.reload();
  const restored=page.getByRole("region",{name:"当前回答",exact:true}).locator('article[data-author="assistant"][data-status="完成"]').last();
  await restored.locator(".panel-content-image img").first().waitFor();
  assert(await restored.locator(".panel-content-icon").count());
  await restored.getByRole("figure",{name:"样例产量"}).waitFor();
  console.log("PASS 图片与图表混排、缺失引用、预览返回、重载保留");
};
exports.live=async(page,root,timeout)=>{
  await page.setViewportSize({width:1440,height:900});
  const file=path.join(root,"factory-sample.png");fs.writeFileSync(file,samplePng());
  const reply=await send(page,`这是离线测试，请把我指定的合成厂房图片 ${file} 用 share_resource 登记后，将真正返回的资源引用作为 image.resource，将图片放左列，右列用纵向容器，顶部小图标 name=factory、tone=accent、size=lg、label=生产 与一句标题组成无 share 的 row，下面放解释文字；全部在同一张云仪原生面板中。不要创建网页，不联网，不要用 Markdown 重复图片。`,Math.min(timeout,150000));
  try { await inspect(page,reply,false); }
  catch(e){console.log("MEDIA_LIVE",await reply.innerText());throw e;}
};

exports.samplePng = samplePng;
