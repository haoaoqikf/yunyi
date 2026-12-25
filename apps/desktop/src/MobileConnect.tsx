import {useState} from "react";
import {Button} from "./design-system/components/Button";
import {pairMobile,scanMobile,unlinkMobile} from "./clientHost";
export function MobileConnect({done}:{done:()=>void}) {
  const [pairing,setPairing]=useState(""),[name,setName]=useState("Android 手机"),[busy,setBusy]=useState(false),[error,setError]=useState("");
  async function connect(scan:boolean) {
    setBusy(true);setError("");
    try { const code=scan?await scanMobile():pairing;
      if(!code) throw new Error("请扫描或粘贴配对码。");
      await pairMobile(code,name);done();
    } catch(e){setError(String(e));} finally{setBusy(false);}
  }
  return <main className="mobile-connect">
    <h1>云仪</h1><h2>连接你的智能中枢</h2>
    <p>电脑端开启「移动端」，让手机连接同一局域网，再扫描一次性配对二维码。</p>
    <label>设备名称<input value={name} maxLength={60} onChange={e=>setName(e.target.value)}/></label>
    <Button disabled={busy||!name.trim()} onClick={()=>void connect(true)}>扫描配对二维码</Button>
    <label>或粘贴配对码<textarea value={pairing} onChange={e=>setPairing(e.target.value)} rows={3} autoComplete="off" spellCheck={false}/></label>
    <Button disabled={busy||!pairing.trim()||!name.trim()} onClick={()=>void connect(false)}>连接</Button>
    {busy&&<p role="status">正在连接…</p>}{error&&<p role="alert">{error}</p>}
    <Button variant="quiet" disabled={busy} onClick={()=>void unlinkMobile().then(()=>setError("本机身份已清除，请重新配对。"))}>清除本机连接</Button>
  </main>;
}
