import { invoke as nativeInvoke, addPluginListener, requestPermissions, checkPermissions } from "@tauri-apps/api/core";
import type { Event as TauriEvent, UnlistenFn } from "@tauri-apps/api/event";

const mobileInvoke = <T>(command:string,args?:Record<string,unknown>) => nativeInvoke<T>("plugin:yunyi-mobile|"+command,args);
export const mobileSaved = () => mobileInvoke<{paired:boolean;host:string;lanPermissionRequired:boolean}>("saved");
export async function permitMobileNetwork() {
  if ((await mobileSaved()).lanPermissionRequired) {
    const previous=await checkPermissions<{lan:string}>("yunyi-mobile");
    const consent=previous.lan==="granted"?previous:await requestPermissions<{lan:string}>("yunyi-mobile");
    if (consent.lan !== "granted") throw new Error("请在 Android 设置中允许云仪访问本地网络。");
  }
}
export async function pairMobile(pairing:string,name:string) {
  await permitMobileNetwork();
  await mobileInvoke("pair",{pairing,name});
  localStorage.clear(); sessionStorage.clear();
}
export async function scanMobile() {
  const current=await checkPermissions<{camera:string}>("barcode-scanner");
  const camera=current.camera==="granted"?current:await requestPermissions<{camera:string}>("barcode-scanner");
  if(camera.camera!=="granted") throw new Error("请允许相机权限，或手动粘贴配对码。");
  const value = await nativeInvoke<{content:string}>("plugin:barcode-scanner|scan",{options:{windowed:false,formats:["QR_CODE"]}});
  return value.content;
}
export async function unlinkMobile() {
  const result = await mobileInvoke<{revoked:boolean}>("unpair");
  localStorage.clear();sessionStorage.clear();
  return result;
}
export const openMobileLink = (url:string) => mobileInvoke("open_link",{url});

export async function listen<T>(name: string, callback: (event: TauriEvent<T>) => void): Promise<UnlistenFn> {
  const listener = await addPluginListener<{name:string;packet:string}>("yunyi-mobile","transport",e=>{
    if (e.name===name || (name==="core-offline" && e.name==="mobile-auth-lost")) {
      if(e.name==="mobile-auth-lost") window.dispatchEvent(new Event("yunyi-mobile-auth-lost"));
      callback({event:name,id:0,payload:JSON.parse(e.packet) as T});
    }
  });
  return () => {void listener.unregister();};
}

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if(command==="startup_snapshot") return null as T;
  if(command==="reconnect"){ await permitMobileNetwork(); await mobileInvoke("connect",{restart:!!args?.restart}); return undefined as T; }
  if(command==="core_request") return JSON.parse((await mobileInvoke<{packet:string}>("rpc",{packet:JSON.stringify(args?.request)})).packet) as T;
  throw new Error("当前移动端不支持此本机操作。");
}
