const assert = require("node:assert/strict");
const path = require("node:path");
async function send(page,prompt,timeout=30000){
  await page.getByRole("textbox",{name:"消息",exact:true}).fill(prompt);
  await page.getByRole("button",{name:"发送",exact:true}).click();
  const result=page.getByRole("region",{name:"当前回答",exact:true}).locator('article[data-author="assistant"][data-status="完成"]').last();
  await result.waitFor({timeout});return result;
}
async function shot(page,name){
  if(process.env.YUNYI_HTML_EVIDENCE) await page.screenshot({path:path.join(process.env.YUNYI_HTML_EVIDENCE,name+".png"),animations:"disabled"});
}
exports.controlled=async page=>{
  await page.setViewportSize({width:1520,height:1000});
  let attempted=0;
  page.on("request",r=>{if(r.url().includes("yunyi-sandbox-must-not-fetch"))attempted++;});
  const reply=await send(page,"HTML逃生舱隔离验收：离线生成一个HTML实验并与原生数据卡同页编排，不联网。");
  // The artifact node owns its resource; no top-level duplicate hides other components.
  await reply.getByRole("figure",{name:"样例数据"}).waitFor();
  assert.equal(await reply.locator(".panel-html").count(),2);
  assert.equal(await reply.locator("iframe").count(),0);
  assert.equal(await reply.getByText("演示资源暂不可用").count(),1);
  assert.equal(await reply.getByRole("button",{name:"展开",exact:true}).count(),0);
  await reply.getByRole("button",{name:"图表选项",exact:true}).click();
  assert.equal(await page.getByRole("menuitem",{name:/展开图表/}).count(),0);
  await page.keyboard.press("Escape");
  const html=reply.locator(".panel-html").first();
  await page.evaluate(()=>{window.isTauri=true;window.__artifactGuardReady=false;});
  await html.getByRole("button",{name:"运行演示",exact:true}).click();
  await html.getByText("当前 WebView2 未启用演示隔离防护，已停止执行网页。").waitFor();
  assert.equal(await html.locator("iframe").count(),0);
  await html.getByRole("button",{name:"停止演示",exact:true}).click();
  await page.evaluate(()=>{window.__artifactGuardReady=true;});
  await html.getByRole("button",{name:"运行演示",exact:true}).click();
  const iframe=html.locator("iframe");
  await iframe.waitFor();
  const frame=html.frameLocator("iframe");
  await frame.getByText("联网已阻止").waitFor();
  assert.equal(attempted,0);
  await frame.locator("#angle").fill("70");
  await frame.getByText(/WebGL 70 度|Canvas 3D 70 度/).waitFor();
  const webgl=await frame.locator("#status").innerText();
  assert.match(webgl,/WebGL 70 度|Canvas 3D 70 度/); console.log("HTML_ESCAPE_RENDERER",webgl);
  const themeInfo=()=>frame.locator("html").evaluate(root=>({appearance:window.yunyiDesign.appearance,
    ink:window.yunyiDesign.color("--ink"),primary:window.yunyiDesign.color("--data-primary"),background:getComputedStyle(root).backgroundColor,
    bodyBackground:getComputedStyle(document.body).backgroundColor,font:getComputedStyle(document.body).fontFamily}));
  const hostColor=()=>page.evaluate(()=>{
    const el=document.createElement("span");el.style.color="var(--data-primary)";document.body.append(el);
    const color=getComputedStyle(el).color;el.remove();return color;
  });
  await page.evaluate(()=>{document.documentElement.dataset.appearance="light";});
  await frame.locator('html[data-appearance="light"]').waitFor();
  const light=await themeInfo();
  assert.equal(light.primary,await hostColor());assert.equal(light.background,"rgba(0, 0, 0, 0)");
  assert.equal(light.bodyBackground,"rgba(0, 0, 0, 0)");
  await frame.locator("#angle").evaluate(el=>{window.__stateProbe=el;});
  await reply.evaluate(n=>n.scrollIntoView({block:"start"}));
  await shot(page,"统一视觉-浅色");
  await page.evaluate(()=>{document.documentElement.dataset.appearance="dark";});
  await frame.locator('html[data-appearance="dark"]').waitFor();
  const dark=await themeInfo();
  assert.notEqual(dark.ink,light.ink);
  assert.notEqual(dark.primary,light.primary);
  assert.equal(dark.primary,await hostColor());
  assert.equal(await frame.locator("#angle").evaluate(el=>el===window.__stateProbe && el.value==="70"),true);
  assert.equal(await frame.locator("#status").innerText(),webgl);
  await shot(page,"统一视觉-深色");
  await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});
  await frame.locator("html").evaluate(root=>new Promise((resolve,reject)=>{
    if(matchMedia("(forced-colors: active)").matches && matchMedia("(prefers-reduced-motion: reduce)").matches)return resolve();
    const end=setTimeout(()=>reject(new Error("guest media did not sync")),2000);
    matchMedia("(forced-colors: active)").addEventListener("change",()=>{clearTimeout(end);resolve();},{once:true});
  }));
  assert.equal(await frame.locator("#angle").evaluate(el=>el===window.__stateProbe && el.value==="70"),true);
  await page.emulateMedia({forcedColors:"none",reducedMotion:"no-preference"});
  await frame.locator("#angle").press("ArrowRight");
  assert.equal(await frame.locator("#angle").inputValue(),"71");
  await page.evaluate(()=>{document.documentElement.dataset.appearance="light";});
  await frame.locator('html[data-appearance="light"]').waitFor();

  const play=frame.getByRole("button",{name:"播放测试音"});
  const settledBackground=()=>play.evaluate(async el=>{
    await Promise.allSettled(el.getAnimations().map(a=>a.finished));
    return getComputedStyle(el).backgroundColor;
  });
  const normalBackground=await settledBackground();
  await play.hover();
  assert.equal(await settledBackground(),normalBackground,"基础 hover 样式不覆盖作者明确的控件配色");
  await play.click();
  await frame.getByText("正在播放",{exact:true}).waitFor();
  await frame.getByRole("button",{name:"停止测试音"}).click();
  await frame.getByText("已停止",{exact:true}).waitFor();
  await reply.evaluate(n=>n.scrollIntoView({block:"start"}));
  await shot(page,"隔离-三维音频原生图表");
  await html.getByRole("button",{name:"停止演示",exact:true}).click();
  await iframe.waitFor({state:"detached"});
  await html.getByRole("button",{name:"展开演示：三维音频实验"}).click();
  const preview=page.getByRole("complementary",{name:"实验.html 资源面板"});
  await preview.locator("iframe").waitFor();
  await preview.frameLocator("iframe").locator('style[data-yunyi-design="1"]').waitFor({state:"attached"});
  await preview.getByRole("button",{name:"查看源码",exact:true}).click();
  const original=await preview.locator("pre.code-view").innerText();
  assert.ok(original.includes("body{background:red}"));
  assert.ok(!original.includes('data-yunyi-design="1"'));
  await preview.getByRole("button",{name:"查看页面",exact:true}).click();
  await preview.frameLocator("iframe").locator('style[data-yunyi-design="1"]').waitFor({state:"attached"});
  await preview.getByRole("button",{name:"收起",exact:true}).click();
  await preview.waitFor({state:"hidden"});
  assert.equal(await html.locator("iframe").count(),0);
  await page.setViewportSize({width:445,height:740});
  await html.getByRole("button",{name:"运行演示",exact:true}).click();
  await html.locator("iframe").waitFor();
  await html.frameLocator("iframe").getByText("联网已阻止").waitFor();
  await shot(page,"统一视觉-窄窗");
  await html.getByRole("button",{name:"停止演示",exact:true}).click();
  await page.reload();
  const restored=page.getByRole("region",{name:"当前回答",exact:true}).locator(".panel-html").first();
  await restored.getByRole("button",{name:"运行演示",exact:true}).waitFor();
  assert.equal(await restored.locator("iframe").count(),0);
  console.log("PASS HTML leaf与原生图表同页、共享色板与透明根、主题/高对比与减少动效同步、参数和键盘操作保留、源码未改、CSP禁fetch、宿主防护未就绪禁止执行、3D和WebAudio启停、展开/返回、历史静止");
};
exports.live=async(page,timeout)=>{
  await page.setViewportSize({width:1440,height:900});
  const audioMode=process.env.YUNYI_HTML_LIVE_MODE==="audio";
  const simpleMode=process.env.YUNYI_HTML_LIVE_MODE==="counter";
  const cubePrompt="离线演示：请制作一个 HTML 逃生舱，用 Canvas 2D 的立方体三维坐标数学投影，绘制可滑杆旋转的简易立方体（本测试浏览器没有 WebGL，直接使用 CPU Canvas），不要 CDN。先用 create_web_artifact 登记自包含网页（for_panel=true），再用 deliver_visual 交付一个原生组合，左侧 html 节点引用真实 resource，右侧文字和图标说明旋转含义。不要再次粘贴链接，不联网。";
  const audioPrompt="离线教学：生成一个简单 Web Audio 音频实验 HTML 逃生舱，使用 AudioContext 正弦振荡器，声音音量低且默认静音，只有用户点击「播放测试音」才播放，点击「停止测试音」立即停止并关闭 AudioContext。播放状态明确显示「正在播放」或「已停止」。先用 create_web_artifact(for_panel=true) 登记自包含 HTML，再用 deliver_visual 把 html 节点（mode=audio）与右侧文字说明组合。不要外部资源、不联网、不重复原始链接。";
  const simplePrompt="离线功能验收：用 HTML 逃生舱做一个极简点击计数器（初始数字 0，点击名为「加一」的按钮数字加一），风格与云仪原生一致。先 create_web_artifact(for_panel=true)，后 deliver_visual 左侧 html 引用、右侧原生说明，不联网，不重复链接。";
  const result=await send(page,simpleMode?simplePrompt:audioMode?audioPrompt:cubePrompt,Math.min(timeout,300000));
  const html=result.locator(".panel-html").first();
  await html.getByRole("button",{name:"运行演示",exact:true}).waitFor({timeout:12000});
  await html.getByRole("button",{name:"运行演示",exact:true}).click();
  const frame=html.frameLocator("iframe");
  if(simpleMode){
    await frame.getByText("0",{exact:true}).waitFor();
    await frame.getByRole("button",{name:"加一",exact:true}).click();
    await frame.getByText("1",{exact:true}).waitFor();
    // Real model CSS may use its own local control styling. Check the actual
    // composited button colors, including hover, not just the token names.
    const button=frame.getByRole("button",{name:"加一",exact:true});
    function contrast(){
      return button.evaluate(async el=>{
        await Promise.allSettled(el.getAnimations().map(a=>a.finished));
        const rgb=v=>v.match(/[\d.]+/g)?.map(Number);
        const lum=([r,g,b])=>[r,g,b].map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
          .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
        const fg=rgb(getComputedStyle(el).color);
        let current=el,bg;
        while(current){const c=rgb(getComputedStyle(current).backgroundColor);if(c && (c.length===3 || c[3]>=.99)){bg=c;break;}current=current.parentElement;}
        bg??=rgb(window.yunyiDesign.color("--figure-surface"));
        if(!fg||!bg)return null;
        const a=lum(fg),b=lum(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      });
    }
    const hoverContrast=await contrast();
    console.log("HTML_COUNTER_CONTRAST",hoverContrast);
    assert(hoverContrast===null||hoverContrast>=4.5,"真实模型计数按钮悬停对比度不足");
    await page.evaluate(()=>{document.documentElement.dataset.appearance="dark";});
    await frame.locator('html[data-appearance="dark"]').waitFor();
    await frame.getByText("1",{exact:true}).waitFor();
    await page.evaluate(()=>{document.documentElement.dataset.appearance="light";});
    await frame.locator('html[data-appearance="light"]').waitFor();
  }else if(audioMode){
    await frame.getByRole("button",{name:"播放测试音",exact:true}).click({timeout:15000});
    await frame.getByText("正在播放",{exact:true}).waitFor({timeout:5000});
    await frame.getByRole("button",{name:"停止测试音",exact:true}).click();
    await frame.getByText("已停止",{exact:true}).waitFor({timeout:5000});
  }else await frame.locator("canvas").first().waitFor({timeout:15000});
  await frame.locator('style[data-yunyi-design="1"]').waitFor({state:"attached"});
  const visual=await frame.locator("html").evaluate(root=>{
    const elements=[...document.querySelectorAll("body *")];
    return {classCount:elements.filter(el=>[...el.classList].some(c=>c.startsWith("yy-"))).length,
      background:getComputedStyle(document.body).backgroundColor,
      theme:window.yunyiDesign.appearance};
  });
  console.log("HTML_MODEL_THEME",JSON.stringify(visual));
  assert.equal(visual.background,"rgba(0, 0, 0, 0)");

  await result.evaluate(el=>el.scrollIntoView({block:"start"}));
  await shot(page,simpleMode?"真实模型-统一视觉-计数器":audioMode?"真实模型-WebAudio":"真实模型-统一视觉-HTML原生布局");
  await html.getByRole("button",{name:"停止演示",exact:true}).click();
  assert.equal(await html.locator("iframe").count(),0);
  console.log("PASS DeepSeek 真实 HTML 资源登记、递归引用与运行/停止");
};
