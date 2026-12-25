import {useEffect,useState} from "react";
import {call} from "./client";
import {Button} from "./design-system/components/Button";
import {Sheet} from "./design-system/components/Sheet";
type Status={enabled:boolean;interfaces:string[];address:string|null;port:number|null;devices:{id:string;name:string;active:boolean}[];error:string|null};
type Grant={pairing:string;qr:string;expires_in:number};
export function MobileSetup(){
 const [open,setOpen]=useState(false),[status,setStatus]=useState<Status>(),[host,setHost]=useState(""),[grant,setGrant]=useState<Grant>(),[deadline,setDeadline]=useState(0),[seconds,setSeconds]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function refresh(){const data=await call<Status>("mobile.status");setStatus(data);setHost(old=>old||data.address||data.interfaces[0]||"");}
 useEffect(()=>{if(!open)return;void refresh().catch(e=>setError(String(e)));const interval=setInterval(()=>void refresh().catch(()=>{}),3000);return()=>clearInterval(interval);},[open]);
 useEffect(()=>{if(!grant)return;const tick=()=>{let left=Math.max(0,Math.ceil((deadline-Date.now())/1000));setSeconds(left);if(!left)setGrant(undefined);};tick();const timer=setInterval(tick,1000);return()=>clearInterval(timer);},[grant,deadline]);
 async function action(method:string,params:Record<string,unknown>={}){setBusy(true);setError("");try{if(method==="mobile.pair"){const data=await call<Grant>(method);setDeadline(Date.now()+data.expires_in*1000);setGrant(data);}else{setStatus(await call<Status>(method,params));setGrant(undefined);}}catch(e){setError(String(e));}finally{setBusy(false);}}
 return <><Button variant="quiet" className="workspace-root-exit" onClick={()=>setOpen(true)}>移动端</Button>{open&&<Sheet className="mobile-setup" label="移动端连接" close={()=>{setOpen(false);setGrant(undefined);}} busy={busy}>
 <h2>移动端连接</h2><p>只允许同一局域网中经过配对的设备访问此智能中枢。</p>
 {status&&!status.enabled&&<><label>电脑局域网地址<select value={host} onChange={e=>setHost(e.target.value)}><option value="">选择网络</option>{status.interfaces.map(ip=><option key={ip}>{ip}</option>)}</select></label><Button disabled={busy||!host} onClick={()=>void action("mobile.enable",{host})}>开启局域网</Button></>}
 {status?.enabled&&<><p>{status.address}:{status.port} · 已开启</p><Button disabled={busy} onClick={()=>void action("mobile.pair")}>生成配对二维码</Button><Button variant="quiet" disabled={busy} onClick={()=>void action("mobile.disable")}>关闭局域网</Button></>}
 {grant&&<div className="mobile-grant"><img src={grant.qr} alt="一次性设备配对二维码"/><p>剩余 {seconds} 秒</p><textarea aria-label="配对码" readOnly value={grant.pairing} onFocus={e=>e.target.select()}/><Button onClick={()=>void navigator.clipboard.writeText(grant.pairing).catch(()=>setError("请手动复制配对码。"))}>复制配对码</Button></div>}
 <h3>已配对设备</h3>{status?.devices.filter(d=>d.active).length?status.devices.filter(d=>d.active).map(d=><div key={d.id} className="mobile-device-row"><span>{d.name}</span><Button variant="quiet" disabled={busy} onClick={()=>void action("mobile.revoke",{id:d.id})}>撤销</Button></div>):<p>暂无设备</p>}
 {(error||status?.error)&&<p role="alert">{error||status?.error}</p>}
 <Button variant="quiet" disabled={busy} onClick={()=>{setOpen(false);setGrant(undefined);}}>完成</Button></Sheet>}</>;
}
