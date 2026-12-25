/** Shared UI host boundary: only the transport/platform adapter differs. */
import { invoke as nativeInvoke, addPluginListener, requestPermissions, checkPermissions } from "@tauri-apps/api/core";
import { listen as nativeListen, type Event as TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";

export const browserClient = () => typeof document !== "undefined" && document.querySelector('meta[name="yunyi-client"][content="web"]') !== null;
export const mobileClient = () => typeof document !== "undefined" && document.querySelector('meta[name="yunyi-client"][content="android"]') !== null;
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
const listeners = new Map<string, Set<(event: TauriEvent<unknown>) => void>>();
let socket: WebSocket | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let online: boolean | undefined;
let cursor = -1;
let backoff = 400;
let stopped = false;
let generation = 0;

function emit(name: string, payload: unknown) {
  for (const listener of listeners.get(name) ?? []) listener({event: name, id: 0, payload});
}

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch("/web/" + path, {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: {"Content-Type": "application/json", "X-Yunyi-Web": "1"},
    body: JSON.stringify(body),
  });
  if (response.status === 401) throw new Error("网页会话已失效，请从云仪桌面重新打开网页端。");
  if (!response.ok) throw new Error("云仪服务暂不可用（" + response.status + "）。");
  return await response.json() as T;
}

/** A single-use launch grant is removed from history before any network request. */
export async function connectBrowser() {
  const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
  if (ticket !== null) {
    history.replaceState(null, "", location.pathname + location.search);
    await post("session", {ticket});
  }
  await post("status");
}

function reconnect() {
  if (stopped || timer || !listeners.size) return;
  timer = setTimeout(() => {
    timer = undefined;
    startSocket();
  }, backoff);
  backoff = Math.min(backoff * 2, 4000);
}

function startSocket() {
  if (stopped || socket || !listeners.size) return;
  const ref = ++generation;
  // No native token in JS. Browser sends the scoped same-origin session cookie.
  const next = new WebSocket((location.protocol === "https:" ? "wss:" : "ws:") +
    "//" + location.host + "/web/events?after=" + cursor);
  socket = next;
  next.onopen = () => {
    if (ref !== generation) return;
    online = true;
    backoff = 400;
    emit("core-online", {});
  };
  next.onmessage = (message) => {
    if (ref !== generation) return;
    try {
      const entry = JSON.parse(message.data);
      if (!Number.isSafeInteger(entry.seq) || entry.seq < 0 || !entry.event) return;
      cursor = entry.seq;
      emit("core-event", entry.event);
    } catch { /* Invalid frames do not change the rendered state. */ }
  };
  next.onclose = () => {
    if (ref !== generation) return;
    socket = null;
    if (online !== false) {
      online = false;
      emit("core-offline", {});
    }
    reconnect();
  };
  next.onerror = () => next.close();
}

function closeSocket() {
  generation++;
  clearTimeout(timer);
  timer = undefined;
  socket?.close();
  socket = null;
  online = undefined;
}

export async function listen<T>(name: string, callback: (event: TauriEvent<T>) => void): Promise<UnlistenFn> {
  if (mobileClient()) {
    const listener = await addPluginListener<{name:string;packet:string}>("yunyi-mobile","transport",e=>{
      if (e.name===name || (name==="core-offline" && e.name==="mobile-auth-lost")) {
        if(e.name==="mobile-auth-lost") window.dispatchEvent(new Event("yunyi-mobile-auth-lost"));
        callback({event:name,id:0,payload:JSON.parse(e.packet) as T});
      }
    });
    return () => {void listener.unregister();};
  }
  if (!browserClient()) return nativeListen<T>(name, callback);
  const callbacks = listeners.get(name) ?? new Set();
  const handler = callback as (event: TauriEvent<unknown>) => void;
  callbacks.add(handler);
  listeners.set(name, callbacks);
  startSocket();
  return () => {
    callbacks.delete(handler);
    if (!callbacks.size) listeners.delete(name);
    if (!listeners.size) closeSocket();
  };
}

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (mobileClient()) {
    if(command==="startup_snapshot") return null as T;
    if(command==="reconnect"){ await permitMobileNetwork(); await mobileInvoke("connect",{restart:!!args?.restart}); return undefined as T; }
    if(command==="core_request") return JSON.parse((await mobileInvoke<{packet:string}>("rpc",{packet:JSON.stringify(args?.request)})).packet) as T;
    throw new Error("当前移动端不支持此本机操作。");
  }
  if (!browserClient()) return nativeInvoke<T>(command, args);
  if (command === "startup_snapshot") return null as T;
  if (command === "core_request") {
    // Never generate another ID on transport failure. Retrying a single
    // envelope is safe only under the Server's persistent receipt contract.
    return await post<T>("rpc", args?.request);
  }
  if (command === "reconnect") {
    await post("status");
    if (args?.restart) {
      closeSocket();
      cursor = -1;
    }
    startSocket();
    return undefined as T;
  }
  throw new Error("当前网页端不支持此原生操作。");
}

export async function logoutBrowser() {
  await post("logout");
  stopped = true;
  closeSocket();
  location.replace("/web/");
}
