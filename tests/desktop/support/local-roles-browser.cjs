/** Production frontend against separate Server, Worker and desktop adapter processes. */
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
    const child=spawn(python,[fixture,role,data,work],{env,stdio:pipe?["pipe","pipe","inherit"]:"ignore"});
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
    browser=await chromium.launch({executablePath:process.env.YUNYI_TEST_CHROMIUM||undefined});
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
    const desktop=await open(1440), narrow=await open(620);
    const text="画柱状图：甲 10、乙 20、丙 30，只用这些数值，不联网。";
    await desktop.getByRole("textbox",{name:"消息"}).fill(text);
    await desktop.getByRole("button",{name:"发送",exact:true}).click();
    await desktop.locator(".panel-chart").first().waitFor({timeout:30000});
    await narrow.locator(".panel-chart").first().waitFor({timeout:30000});
    if(process.env.YUNYI_ROLE_EVIDENCE){
      fs.mkdirSync(process.env.YUNYI_ROLE_EVIDENCE,{recursive:true});
      await desktop.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"roles-wide.png")});
      await narrow.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"roles-narrow.png")});
    }
    // Closing one renderer neither kills the independent adapter's sibling
    // roles nor drops the other renderer's current answer.
    await desktop.close();
    assert((await health()).status.worker.online);
    assert.equal(await narrow.locator(".panel-chart").count(),1);
    await narrow.getByRole("textbox",{name:"消息"}).fill("查看后台任务");
    await narrow.getByRole("button",{name:"发送",exact:true}).click();
    await narrow.getByRole("region",{name:"后台任务",exact:true}).waitFor();
    const before=await health();
    const exited=new Promise(resolve=>serverProc.once("exit",resolve));
    const stopped=await fetch("http://127.0.0.1:"+before.descriptor.port+"/v1/control/server",{
      method:"POST",headers:{Authorization:"Bearer "+before.descriptor.client_token}
    });
    assert(stopped.ok);
    await Promise.race([exited,delay(15000).then(()=>{throw Error("服务器未退出");})]);
    await narrow.getByText("本地核心已连接",{exact:true}).waitFor({state:"hidden",timeout:15000});
    serverProc=launch("server");
    await wait(async()=>{const next=await health();return next?.descriptor.epoch!==before.descriptor.epoch && next?.status.worker.online;});
    await narrow.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
    await narrow.getByRole("button",{name:"返回对话",exact:true}).first().click();
    await narrow.locator(".panel-chart").first().waitFor({timeout:15000});
    console.log("PASS 生产 React + 实际三角色进程：双客户端同步原生柱图、关闭一端、后台任务入口、服务重启重连恢复");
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
