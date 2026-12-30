import type { ResourceReference } from "./contracts/resource";
import { useEffect, useState } from "react";
import { call } from "./client";

const CHUNK = 4 * 1024 * 1024;
const CACHE_LIMIT = 8;
const urls = new Map<string, Promise<string>>();
const texts = new Map<string, Promise<string>>();
const order: string[] = [];
const urlObservers = new Map<string, Set<(url: string) => void>>();

export function resourceKey(ref: { id: string; version: number }) {
  return `${ref.id}/${ref.version}`;
}

export function parseResourceHref(href: string) {
  const match = /^resource:([0-9a-f-]{36})(?:\/(\d{1,9}))?(?:#p([1-9]\d{0,3}))?$/i.exec(href.trim());
  if (!match || (match[3] && !match[2])) return null;
  return { id: match[1].toLowerCase(), version: Number(match[2] ?? 1), paragraph: match[3] ? Number(match[3]) : undefined };
}

/** 回答正文只放行资源协议、普通网页与邮件链接；其余交给纯文本。 */
export function allowUrl(url: string) {
  const value = url.trim();
  return /^(?:resource:|https?:|mailto:|#)/i.test(value) ? value : "";
}

export function findResource(
  resources: ResourceReference[] | undefined,
  href: string,
) {
  const parsed = parseResourceHref(href);
  if (!parsed) return null;
  return resources?.find(
    (item) => item.id === parsed.id && item.version === parsed.version,
  ) ?? null;
}

async function fetchBlob(ref: ResourceReference): Promise<Blob> {
  const parts: BlobPart[] = [];
  let offset = 0;
  let type: string | undefined;
  let size: number | undefined;
  for (let guard = 0; guard < 4096; guard++) {
    const result = await call<{
      resource: { media_type: string; size: number };
      content_base64: string;
    }>("resource.get", {
      id: ref.id,
      version: ref.version,
      start: offset,
      length: CHUNK,
    });
    const { media_type, size: declared } = result.resource;
    const invalid = () => new Error("资源内容不完整，请重试。");
    if (!Number.isSafeInteger(declared) || declared < 0 || (size !== undefined && (size !== declared || type !== media_type))) throw invalid();
    size = declared;
    type = media_type;
    const binary = atob(result.content_base64);
    if (binary.length !== Math.min(CHUNK, size - offset)) throw invalid();
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    parts.push(bytes);
    offset += bytes.length;
    if (offset === size) return new Blob(parts, { type });
  }
  throw new Error("资源超出可预览范围。");
}

function remember(key: string, value: Promise<string>, cache: Map<string, Promise<string>>) {
  cache.set(key, value);
  const previous = order.indexOf(key);
  if (previous !== -1) order.splice(previous, 1);
  order.push(key);
  trimResourceCache();
}

function trimResourceCache() {
  // 活跃预览、下载与播放共用 URL。容量限制只淘汰没有挂载使用者的资源。
  while (order.length > CACHE_LIMIT) {
    const index = order.findIndex((key) => !urlObservers.has(key));
    if (index < 0) return;
    const [oldest] = order.splice(index, 1);
    const stale = urls.get(oldest);
    urls.delete(oldest);
    texts.delete(oldest);
    void stale?.then((url) => URL.revokeObjectURL(url)).catch(() => {});
  }
}

export function loadResourceUrl(ref: ResourceReference) {
  const key = resourceKey(ref);
  const cached = urls.get(key);
  if (cached) return cached;
  const promise = fetchBlob(ref)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      // 右侧重试成功时，同一版本的既有缩略图要退出错误态。
      // 只同步实际读取到的 URL，显示组件仍各自判断能否解码。
      if (urls.get(key) === promise) {
        for (const update of urlObservers.get(key) ?? []) update(url);
      }
      return url;
    })
    .catch((error) => {
      // 失败不留在缓存里，重试仍会重新读取。
      if (urls.get(key) === promise) urls.delete(key);
      throw error;
    });
  remember(key, promise, urls);
  return promise;
}

export function loadResourceText(ref: ResourceReference) {
  const key = resourceKey(ref);
  const cached = texts.get(key);
  if (cached) return cached;
  const promise = fetchBlob(ref).then(readBlobText).catch((error) => {
    if (texts.get(key) === promise) texts.delete(key);
    throw error;
  });
  remember(key, promise, texts);
  return promise;
}

function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") return blob.text();
  // 旧版 WebView 与测试环境没有 Blob.text。
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("资源当前不可读取。"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(blob);
  });
}

export function useResourceUrl(ref: ResourceReference | null) {
  const key = ref && resourceKey(ref);
  const [state, setState] = useState<{ key?: string; url?: string; error?: string }>({});
  useEffect(() => {
    if (!ref) return;
    let active = true;
    const key = resourceKey(ref);
    const observers = urlObservers.get(key) ?? new Set();
    const recover = (url: string) => {
      if (active) setState((previous) => previous.error ? { key, url } : previous);
    };
    observers.add(recover);
    urlObservers.set(key, observers);
    setState({});
    void loadResourceUrl(ref)
      .then((url) => {
        if (active) setState({ key, url });
      })
      .catch((error: Error) => {
        if (active) setState({ key, error: error.message || "资源当前不可读取。" });
      });
    return () => {
      active = false;
      observers.delete(recover);
      // 切换阅读模式时 React 先卸载旧视图，再挂载同版本的新视图。
      // 等本次交接完成后再淘汰，避免短暂无订阅时撤销仍要显示的图片。
      if (!observers.size) queueMicrotask(() => {
        if (observers.size || urlObservers.get(key) !== observers) return;
        urlObservers.delete(key);
        trimResourceCache();
      });
    };
  }, [ref?.id, ref?.version]);
  return key && state.key === key ? state : {};
}

export function useResourceText(ref: ResourceReference | null) {
  const key = ref && resourceKey(ref);
  const [state, setState] = useState<{ key?: string; text?: string; error?: string }>({});
  useEffect(() => {
    if (!ref || !key) return;
    let active = true;
    setState({});
    void loadResourceText(ref)
      .then((text) => {
        if (active) setState({ key, text });
      })
      .catch((error: Error) => {
        if (active) setState({ key, error: error.message || "资源当前不可读取。" });
      });
    return () => {
      active = false;
    };
  }, [ref?.id, ref?.version]);
  return key && state.key === key ? state : {};
}


/** 不透明沙箱只回报展示尺寸；不把文档、参数、链接或命令交给父页面。 */
const visualSizeScript = `<script>(function(){
  function start(){
    function measure(){
      var root=document.documentElement,body=document.body,clipped=false,right=0,bottom=0;
      if(!body) return;
      var width=root.clientWidth;
      document.querySelectorAll("main,svg,canvas,input:not([type=hidden]),select,button,textarea,[role=slider]").forEach(function(el){
        var rect=el.getBoundingClientRect();
        if(rect.width<=0 || rect.height<=0) return;
        right=Math.max(right,rect.right+window.scrollX);
        bottom=Math.max(bottom,rect.bottom+window.scrollY);
        if(rect.left+window.scrollX < -3 || rect.top+window.scrollY < -3) clipped=true;
        var at=el.parentElement;
        while(at && at!==root && at!==body){
          var style=getComputedStyle(at),box=at.getBoundingClientRect();
          if((/^(hidden|clip|auto|scroll)$/.test(style.overflowX) &&
            (rect.left<box.left-3 || rect.right>box.right+3)) ||
            (/^(hidden|clip|auto|scroll)$/.test(style.overflowY) &&
            (rect.top<box.top-3 || rect.bottom>box.bottom+3))) clipped=true;
          at=at.parentElement;
        }
      });
      parent.postMessage({type:"yunyi.visual-size",width:window.innerWidth,usableWidth:width,
        extent:Math.ceil(Math.max(right,root.scrollWidth,body.scrollWidth)),
        height:Math.ceil(Math.max(bottom+12,root.scrollHeight,body.scrollHeight)),
        viewportHeight:root.clientHeight,clipped:clipped},"*");
    }
    var ticket=0;
    // 测量阶段 iframe 刻意不可见；离屏窗口可能暂停动画帧，但这里仍需握手。
    function schedule(){ clearTimeout(ticket);ticket=setTimeout(measure,20); }
    measure();
    if(window.ResizeObserver) new ResizeObserver(schedule).observe(document.body);
    window.addEventListener("load",schedule,{once:true});
    window.addEventListener("resize",schedule);
    document.addEventListener("input",schedule);
    document.addEventListener("change",schedule);
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();
})();</script>`;

/** 保留文档模式，在页面运行前装好查看状态和可选的尺寸通知。 */
export function injectViewParams(html: string, params: Record<string, unknown>, inline = false) {
  let script = inline ? visualSizeScript : "";
  const payload = JSON.stringify(params ?? {}).replace(/</g, "\\u003c");
  // 初次装载时，先在沙箱内派发恢复参数，再允许它发布参数变化。
  // 否则同时开两种预览会短暂把正在操作的预览重置成网页自己的初始值。
  script += `<script>(function(){var params=${payload};` +
    `function restore(){if(Object.keys(params).length)window.dispatchEvent(new MessageEvent("message",` +
    `{data:{type:"yunyi.restore",params:params},source:window,origin:"null"}));` +
    `parent.postMessage({type:"yunyi.preview-ready"},"*")}` +
    `if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",restore,{once:true})}` +
    `else{restore()}})();</script>`;
  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (head) => head + script);
  }
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0];
  return doctype ? doctype + script + html.slice(doctype.length) : script + html;
}


/** Self-contained artifacts run without remote requests or privileged host APIs.
 * Native WebView2 separately blocks child frame navigation. A CSP alone cannot
 * reliably block location assignments or bound an infinite JS loop. */
export function restrictArtifactHtml(html: string) {
  const policy = "default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0];
  return doctype ? doctype + meta + html.slice(doctype.length) : "<!doctype html>" + meta + html;
}
