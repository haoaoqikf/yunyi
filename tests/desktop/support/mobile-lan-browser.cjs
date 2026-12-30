/** Production shared Android UI in Chromium with native IPC boundary substituted.
 * Real HTTPS (pinned fixture CA), WebSocket, Server and history; not Android WebView.
 */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), os=require("node:os"),
  http=require("node:http"), https=require("node:https"), crypto=require("node:crypto"), {spawn}=require("node:child_process"),
  {chromium}=require("playwright-core"), WebSocket=require("ws"), {setTimeout:delay}=require("node:timers/promises");
const repo=path.resolve(__dirname,"../../.."), dist=path.join(repo,"apps/desktop/dist-android");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"yunyi-mobile-browser-")), data=path.join(temp,"data"), work=path.join(temp,"work");
fs.mkdirSync(data); fs.mkdirSync(work);
let child,browser,server,ws,cred,ca,base,page;
const env={...process.env,ROLE_TEST_PROVIDER:"http://127.0.0.1:1",ROLE_TEST_WEB_FIXTURE:"1",ROLE_TEST_MOBILE_LOOPBACK:"1"};
delete env.OPENCODE_GO_API_KEY; for(const k of ["ALL_PROXY","all_proxy","HTTP_PROXY","http_proxy","HTTPS_PROXY","https_proxy"])delete env[k];
const packet=(method,params={})=>({version:1,kind:"request",id:crypto.randomUUID(),method,params});
async function wait(fn,ms=45000){const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await delay(150);}throw Error("等待超时");}
async function native(method,params={}){
 const d=JSON.parse(fs.readFileSync(path.join(data,"runtime/server.json")));
 const resp=await fetch("http://127.0.0.1:"+d.port+"/v1/rpc",{method:"POST",headers:{"Authorization":"Bearer "+d.client_token,"Content-Type":"application/json"},body:JSON.stringify(packet(method,params))});
 const body=await resp.json();assert(resp.ok&&!body.error,JSON.stringify(body));return body.result;
}
function mobile(p,body){
 return new Promise((resolve,reject)=>{
  const headers=body?{"Content-Type":"application/json"}:{};
  if(cred)headers.Authorization="Bearer "+cred.token;
  const req=https.request(base+p,{method:body?"POST":"GET",ca,headers},res=>{
   let value="";res.setEncoding("utf8");res.on("data",c=>value+=c);res.on("end",()=>{if(res.statusCode!==200)reject(Error("mobile "+res.statusCode));else resolve(JSON.parse(value));});
  });req.on("error",reject);req.end(body?JSON.stringify(body):undefined);
 });
}
async function main(){
 child=spawn(process.env.YUNYI_TEST_PYTHON||"python",[path.join(repo,"packages/core/tests/fixtures/role_process.py"),"server",data,work],{env,stdio:"ignore"});
 await wait(()=>native("status"));
 const state=await native("mobile.enable",{host:"127.0.0.1",port:17680});assert(state.enabled);
 const grant=await native("mobile.pair");base="https://127.0.0.1:17680";ca=fs.readFileSync(path.join(data,"runtime/mobile-cert.pem"));
 const cert=new crypto.X509Certificate(ca);assert.equal(cert.fingerprint256.replaceAll(":","").toLowerCase(),JSON.parse(grant.pairing).pin);
 const mime={".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".html":"text/html",".woff2":"font/woff2"};
 server=http.createServer((req,res)=>{
  const target=path.resolve(dist,"."+decodeURIComponent(new URL(req.url,"http://localhost").pathname));
  const file=target===dist?path.join(dist,"index.html"):target;
  if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  res.setHeader("Content-Type",mime[path.extname(file)]||"application/octet-stream");fs.createReadStream(file).pipe(res);
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 browser=await chromium.launch({executablePath:process.env.YUNYI_TEST_CHROMIUM||undefined});
 page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const emit=(name,packet={})=>page.evaluate(({name,packet})=>window.__mobileEmit({name,packet:JSON.stringify(packet)}),{name,packet}).catch(()=>{});
 await page.exposeBinding("__mobileCommand",async(_,cmd,args)=>{
   if(cmd==="saved")return {paired:!!cred,lanPermissionRequired:false};
   if(cmd==="pair"){const code=JSON.parse(args.pairing);cred=await mobile("/mobile/pair",{ticket:code.ticket,name:args.name});return {paired:true};}
   if(cmd==="connect"){
    const s=await mobile("/mobile/status");ws?.close();ws=new WebSocket(base.replace("https:","wss:")+"/mobile/events?epoch="+s.epoch+"&after=-1",{ca,headers:{Authorization:"Bearer "+cred.token}});
    ws.on("open",()=>void emit("core-online"));ws.on("message",msg=>void emit("core-event",JSON.parse(msg).event));ws.on("close",()=>void emit("core-offline"));return {};
   }
   if(cmd==="rpc")return {packet:JSON.stringify(await mobile("/mobile/rpc",JSON.parse(args.packet)))};
   if(cmd==="unpair"){await mobile("/mobile/logout",{});cred=null;ws?.close();return {revoked:true};}
   throw Error("unsupported command "+cmd);
 });
 await page.addInitScript(()=>{
  let seq=0;const callbacks=new Map(),channels=new Map();
  window.__mobileEmit=(value)=>{for(const [id,index] of channels){callbacks.get(id)?.({index,message:value});channels.set(id,index+1);}};
  window.__TAURI_INTERNALS__={
    transformCallback:fn=>{callbacks.set(++seq,fn);return seq;},
    unregisterCallback:id=>callbacks.delete(id),
    invoke:(cmd,args={})=>{
     const method=cmd.replace("plugin:yunyi-mobile|","");
     if(method==="register_listener"){channels.set(args.handler.id,0);return Promise.resolve();}
     if(method==="remove_listener"){channels.delete(args.channelId);return Promise.resolve();}
     if(cmd.startsWith("plugin:yunyi-mobile|")) return window.__mobileCommand(method,args);
     throw Error("unsupported UI host "+cmd);
    }
  };
 });
 await page.goto("http://127.0.0.1:"+server.address().port);
 await page.getByRole("heading",{name:"连接你的智能中枢"}).waitFor();
 await page.getByRole("textbox",{name:"或粘贴配对码"}).fill(grant.pairing);
 await page.getByRole("button",{name:"连接",exact:true}).click();
 await page.getByText("本地核心已连接",{exact:true}).waitFor({timeout:30000});
 const question="画柱状图：甲 10、乙 20、丙 30，只用这些数值，不联网。";
 await page.getByRole("textbox",{name:"消息"}).fill(question);
 await page.getByRole("button",{name:"发送",exact:true}).click();
 await page.locator(".panel-chart").first().waitFor({timeout:45000});
 assert((await native("timeline")).messages.some(m=>m.body===question));
 const widths=await page.evaluate(()=>({body:document.documentElement.scrollWidth,window:window.innerWidth}));
 assert(widths.body<=widths.window+2,JSON.stringify(widths));
 if(process.env.YUNYI_ROLE_EVIDENCE){fs.mkdirSync(process.env.YUNYI_ROLE_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"mobile-chart.png")});}
 const desktopQuestion="画柱状图：春 11、夏 22、秋 33，只用这些数值，不联网。";
 await native("chat.send",{text:desktopQuestion,viewport:{width:1440,height:800}});
 await wait(async()=>{const latest=page.getByRole("button",{name:"最新回答",exact:true});if(await latest.isVisible())await latest.click();return await page.locator(".panel-chart").getByText("秋",{exact:true}).count()>0;},45000);
 await page.getByRole("button",{name:"历史",exact:true}).click();
 await page.getByText(question,{exact:false}).first().waitFor({timeout:30000});
 if(process.env.YUNYI_ROLE_EVIDENCE)await page.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"mobile-history.png")});
 await page.getByRole("button",{name:"返回对话",exact:true}).click();
 await page.getByRole("button",{name:"设置",exact:true}).click();
 await page.getByText("模型配置和高风险操作授权在电脑管理。",{exact:true}).waitFor();
 assert(await page.getByRole("button",{name:"解除设备连接",exact:true}).isVisible());
 assert.equal(await page.getByRole("button",{name:"移动端",exact:true}).count(),0);
 if(process.env.YUNYI_ROLE_EVIDENCE)await page.screenshot({path:path.join(process.env.YUNYI_ROLE_EVIDENCE,"mobile-settings.png")});
 console.log("PASS production Android UI + real TLS Server + mobile/desktop history + chart viewport + mobile settings");
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{ws?.terminate();await browser?.close();server?.close();child?.kill();
 await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
});
