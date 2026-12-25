/** Browser production entry (no native bridge mock), paired with the desktop adapter. */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const http=require("node:http");
const readline=require("node:readline");
const {spawn}=require("node:child_process");
const {chromium}=require("playwright-core");
const {setTimeout:delay}=require("node:timers/promises");
const repo=path.resolve(__dirname,"../../..");
const dist=path.join(repo,"apps/desktop/dist");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"yunyi-roles-browser-"));
const data=path.join(temp,"data"), work=path.join(temp,"work");
fs.mkdirSync(data);fs.mkdirSync(work);
const children=[];
const python=process.env.YUNYI_TEST_PYTHON||"python";
const fixture=path.join(repo,"packages/core/tests/fixtures/role_process.py");
const env={...process.env,ROLE_TEST_PROVIDER:"http://127.0.0.1:1"};
delete env.OPENCODE_GO_API_KEY;
// Local fixture connections must not be sent through a host test proxy.
env.NO_PROXY = [env.NO_PROXY, "127.0.0.1", "localhost"].filter(Boolean).join(",");
env.no_proxy = env.NO_PROXY;
if(process.env.YUNYI_ROLE_LIVE !== "1"){
  for(const key of ["ALL_PROXY","all_proxy","HTTP_PROXY","http_proxy","HTTPS_PROXY","https_proxy"]) delete env[key];
}
const live = process.env.YUNYI_ROLE_LIVE === "1";
if(live){
  env.ROLE_TEST_PROVIDER="https://opencode.ai/inference/go/openai/v1";
  env.ROLE_TEST_MODEL="deepseek-v4.1-flash";
}
const mime={".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".html":"text/html",".woff2":"font/woff2"};
const server=http.createServer((req,res)=>{
    const target=path.resolve(dist,"."+decodeURIComponent(new URL(req.url,"http://localhost").pathname));
    const file=target===dist?path.join(dist,"index.html"):target;
    if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){
      res.writeHead(404);res.end();return;
    }
    res.setHeader("Content-Type",mime[path.extname(file)]||"application/octet-stream");
    fs.createReadStream(file).pipe(res);
});
let browser;
function launch(role,pipe=false){
    const roleEnv={...env};
    if(live && role==="server")roleEnv.ROLE_TEST_KEY=process.env.OPENCODE_GO_API_KEY;
    else if(role==="server")roleEnv.ROLE_TEST_WEB_FIXTURE="1";
    const child=spawn(python,[fixture,role,data,work],{env:roleEnv,stdio:pipe?["pipe","pipe","inherit"]:"ignore"});
    children.push(child);
    return child;
}
async function wait(fn,ms=45000){
    const until=Date.now()+ms;
    while(Date.now()<until){
      try{const result=await fn();if(result)return result;}catch{}
      await delay(150);
    }
    throw Error("角色等待超时");
}
async function health(){
    const descriptor=JSON.parse(fs.readFileSync(path.join(data,"runtime/server.json"),"utf8"));
    const response=await fetch("http://127.0.0.1:"+descriptor.port+"/v1/health",
      {headers:{Authorization:"Bearer "+descriptor.client_token},signal:AbortSignal.timeout(1000)});
    if(response.ok)return {descriptor,status:await response.json()};
}
async function main(){
    let serverProc=launch("server");
    await wait(health);
    launch("worker");
    await wait(async()=> (await health())?.status.worker.online);
    const adapter=launch("client",true);
    const pending=new Map(), pages=new Set();
    readline.createInterface({input:adapter.stdout}).on("line",line=>{
      const packet=JSON.parse(line);
      if(packet.kind==="response"){
        pending.get(packet.id)?.resolve(packet);pending.delete(packet.id);
      } else if(packet.kind==="event") {
        for(const page of pages){
          const native=packet.name==="core-offline"?"core-offline":packet.name==="core-online"?"core-online":"core-event";
          void page.evaluate(({packet,native})=>window.__dispatch(packet,native),{packet,native}).catch(()=>{});
        }
      }
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    browser=await chromium.launch({executablePath:process.env.YUNYI_TEST_CHROMIUM||undefined,env});
    async function open(width){
      const page=await browser.newPage({viewport:{width,height:800}});
      pages.add(page);
      await page.exposeBinding("__rpc",(_,packet)=>new Promise((resolve,reject)=>{
        pending.set(packet.id,{resolve,reject});
        adapter.stdin.write(JSON.stringify(packet)+"\n");
        setTimeout(()=>{if(pending.delete(packet.id))reject(Error("请求超时"));},120000).unref();
      }));
      await page.addInitScript(()=>{
        let seq=0;const callbacks=new Map(),listeners=new Map();
        window.__dispatch=(payload,name)=>{
          for(const [id,item] of listeners)if(item.event===name)callbacks.get(item.handler)?.({event:name,id,payload});
        };
        window.__TAURI_INTERNALS__={
          transformCallback: fn=>{callbacks.set(++seq,fn);return seq;},
          invoke: (cmd,args)=>{
            if(cmd==="core_request")return window.__rpc(args.request);
            if(cmd==="plugin:event|listen"){listeners.set(++seq,args);return seq;}
            if(cmd==="startup_snapshot")return null;
            if(cmd==="artifact_guard_ready")return true;
            if(["reconnect","sync_titlebar","plugin:event|unlisten"].includes(cmd))return null;
            throw Error("未知宿主操作 "+cmd);
          }
        };
        window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
      });
      await page.goto("http://127.0.0.1:"+server.address().port);
      await page.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
      return page;
    }
    const desktop=await open(1440);
    let native=await health();
    const addr=()=>"http://127.0.0.1:"+native.descriptor.port;
    const ticket=async()=>{
      const resp=await fetch(addr()+"/v1/web/ticket",{method:"POST",headers:{Authorization:"Bearer "+native.descriptor.client_token}});
      assert(resp.ok);return (await resp.json()).url;
    };
    const web=await browser.newPage({viewport:{width:1440,height:850}});
    const anonymous=await browser.newPage();
    await anonymous.goto(addr()+"/web/");
    await anonymous.getByRole("heading",{name:"连接本机智能中枢"}).waitFor();
    const launchURL=await ticket();
    await web.goto(launchURL);
    await web.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
    assert(!web.url().includes("#ticket"));
    assert.equal(await web.evaluate(()=>!("__TAURI_INTERNALS__" in window)),true);
    assert.equal(await web.evaluate(()=>document.cookie.includes("yunyi_web_")),false);
    await anonymous.goto(launchURL);
    await anonymous.getByRole("heading",{name:"连接本机智能中枢"}).waitFor();
    const cookies=await web.context().cookies();
    assert(cookies.some(c=>c.httpOnly&&c.sameSite==="Strict"&&c.path==="/web"));
    async function browserPost(url,body,origin=addr(),custom=true){
      return await fetch(addr()+url,{method:"POST",headers:{Origin:origin,...(custom?{"X-Yunyi-Web":"1"}:{}),
        "Content-Type":"application/json",Cookie:cookies.map(c=>c.name+"="+c.value).join("; ")},body:JSON.stringify(body)});
    }
    const packet={version:1,kind:"request",id:"browser-security",method:"timeline",params:{}};
    assert.equal((await browserPost("/web/rpc",packet,"https://evil.example")).status,403);
    assert.equal((await browserPost("/web/rpc",packet,addr(),false)).status,403);
    assert.equal((await browserPost("/v1/rpc",packet)).status,401);
    assert.equal((await browserPost("/v1/control/server",{})).status,401);
    assert.equal((await browserPost("/v1/worker/poll",{})).status,401);
    assert.equal((await browserPost("/web/rpc",{...packet,method:"web.open_local"})).status,403);
    assert.equal(await new Promise((resolve,reject)=>{
      http.get(addr()+"/web/",{headers:{Host:"evil.example"}},response=>{response.resume();resolve(response.statusCode);}).on("error",reject);
    }),403);
    const rejectedWs=await new Promise((resolve,reject)=>{
      const request=http.request(addr()+"/web/events?after=-1",{method:"GET",headers:{
        Upgrade:"websocket",Connection:"Upgrade","Sec-WebSocket-Version":"13",
        "Sec-WebSocket-Key":require("node:crypto").randomBytes(16).toString("base64"),
        Origin:"https://evil.example",Cookie:cookies.map(c=>c.name+"="+c.value).join("; "),
      }},res=>{res.resume();resolve(res.statusCode);});
      request.on("upgrade",(_,socket)=>{socket.destroy();resolve(101);});
      request.on("error",reject);request.end();
    });
    assert.equal(rejectedWs,403);
    const trapHits=[];
    const trap=http.createServer((req,res)=>{trapHits.push(req.url);res.end("network reached");});
    await new Promise(resolve=>trap.listen(0,"127.0.0.1",resolve));
    try {
      const escapeURL="http://127.0.0.1:"+trap.address().port+"/escape";
      // Isolated artifact frame under the same real browser page CSP.
      await web.evaluate(url=>{
        const frame=document.createElement("iframe");
        frame.id="sandbox-probe";frame.sandbox="allow-scripts";frame.style.position="fixed";frame.style.zIndex="99999";frame.style.top="30px";
        frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; connect-src \'none\'; img-src \'none\'"><button id="probe" onclick="parent.postMessage(123,\'*\')">运行</button><script>fetch('+JSON.stringify(url)+').catch(()=>{});setTimeout(()=>location.href='+JSON.stringify(url)+',3500)</script>';
        document.body.append(frame);
        window.__artifactProbe=false;
        window.addEventListener("message",e=>{if(e.source===frame.contentWindow&&e.data===123)window.__artifactProbe=true;});
      },escapeURL);
      await web.frameLocator("#sandbox-probe").getByRole("button",{name:"运行"}).click();
      await wait(()=>web.evaluate(()=>window.__artifactProbe));
      await delay(4000);
      assert.deepEqual(trapHits,[],"artifact frame fetched or navigated off-origin");
      await web.locator("#sandbox-probe").evaluate(el=>el.remove());
    }finally{await new Promise(resolve=>trap.close(resolve));}
    console.log("PASS auth/role separation and sandbox network isolation");
    const question="画柱状图：甲 10、乙 20、丙 30，只用这些数值，不联网。";
    await web.getByRole("textbox",{name:"消息"}).fill(question);
    await web.getByRole("button",{name:"发送",exact:true}).click();
    await web.locator(".panel-chart").first().waitFor({timeout:45000});
    await desktop.locator(".panel-chart").first().waitFor({timeout:45000});
    console.log("PASS browser → desktop chart");
    if(process.env.YUNYI_ROLE_EVIDENCE){
      fs.mkdirSync(process.env.YUNYI_ROLE_EVIDENCE,{recursive:true});
      await web.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"web-wide.png")});
      await web.setViewportSize({width:620,height:800});
      await web.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"web-narrow.png")});
    }
    await desktop.getByRole("textbox",{name:"消息"}).fill("画柱状图：春 11、夏 22、秋 33，只用这些数值，不联网。");
    await desktop.getByRole("button",{name:"发送",exact:true}).click();
    await wait(async()=>{
      const latest=web.getByRole("button",{name:"最新回答",exact:true});
      if(await latest.isVisible())await latest.click();
      return await web.locator(".panel-chart").getByText("秋",{exact:true}).count()>0;
    },45000);
    console.log("PASS desktop → browser chart");
    await desktop.close();
    assert((await health()).status.worker.online);
    // The actual Worker file write runs in both deterministic and live-model modes.
    {
      await web.getByRole("textbox",{name:"消息"}).fill("请直接使用 write_file 文件写入工具，在测试项目目录新建 web-result.txt，文件内容只写“网页端实际任务完成”。不要使用终端或 PowerShell，不要联网。");
      await web.getByRole("button",{name:"发送",exact:true}).click();
      await wait(()=>fs.existsSync(path.join(work,"web-result.txt")),90000);
      assert.equal(fs.readFileSync(path.join(work,"web-result.txt"),"utf8"),"网页端实际任务完成");
      console.log("PASS "+(live?"real model":"deterministic model fixture")+" Worker file result");
    }
    await web.reload();
    await web.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
    await web.getByText(/网页端实际任务完成/).first().waitFor({timeout:30000});
    if(!live){
      await web.getByRole("textbox",{name:"消息"}).fill("请创建一个名为 web-test.html 的自包含内嵌网页，包含按钮点按测试，点击后显示执行成功。不要联网。");
      await web.getByRole("button",{name:"发送",exact:true}).click();
      const artifact=web.frameLocator("iframe[title='web-test.html']").first();
      await artifact.getByRole("button",{name:"点按测试"}).click({timeout:30000});
      await artifact.getByText("执行成功",{exact:true}).waitFor({timeout:10000});
      console.log("PASS actual registered HTML resource and sandboxed interactive runtime");
    }
    await web.getByRole("textbox",{name:"消息"}).fill("查看后台任务");
    await web.getByRole("button",{name:"发送",exact:true}).click();
    await web.getByRole("region",{name:"后台任务",exact:true}).waitFor({timeout:30000});
    await web.close();
    assert((await health()).status.worker.online);
    const exited=new Promise(resolve=>serverProc.once("exit",resolve));
    await fetch(addr()+"/v1/control/server",{method:"POST",headers:{Authorization:"Bearer "+native.descriptor.client_token}});
    await Promise.race([exited,delay(15000).then(()=>{throw Error("服务器未退出");})]);
    const old=native.descriptor.epoch;
    serverProc=launch("server");
    native=await wait(async()=>{const next=await health();return next && next.descriptor.epoch!==old&&next.status.worker.online?next:null;});
    const restored=await browser.newPage();
    await restored.goto(await ticket());
    await restored.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
    const history=await restored.evaluate(async()=>{
      const result=await fetch("/web/rpc",{method:"POST",headers:{"X-Yunyi-Web":"1","Content-Type":"application/json"},body:JSON.stringify({version:1,kind:"request",id:crypto.randomUUID(),method:"timeline",params:{}})});
      return await result.json();
    });
    assert(history.result.messages.some(m=>m.body?.includes("春 11")));
    assert(history.result.messages.some(m=>m.body?.includes("甲 10")));
    await restored.getByRole("button",{name:"退出网页",exact:true}).click();
    await restored.getByRole("heading",{name:"连接本机智能中枢"}).waitFor({timeout:15000});
    console.log("PASS browser session, role isolation, multi-client bidirectional native charts, reload/logout, independent Worker and Server restart"+(live?", real DeepSeek file write":""));
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
    for(const child of children.reverse()){
      if(child.exitCode!==null||child.signalCode!==null)continue;
      const exited=new Promise(resolve=>child.once("exit",resolve));
      child.kill();
      if(await Promise.race([exited.then(()=>true),delay(3000).then(()=>false)])===false){
        child.kill("SIGKILL");
        await exited;
      }
    }
    fs.rmSync(temp,{recursive:true,force:true});
});
