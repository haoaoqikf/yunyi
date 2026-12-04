import { useEffect, useState } from "react";
import { call, type ResourceReference } from "./client";

const CHUNK = 4 * 1024 * 1024;
const CACHE_LIMIT = 8;
const urls = new Map<string, Promise<string>>();
const texts = new Map<string, Promise<string>>();
const order: string[] = [];

export function resourceKey(ref: { id: string; version: number }) {
  return `${ref.id}/${ref.version}`;
}

export function parseResourceHref(href: string) {
  const match = /^resource:([0-9a-f-]{36})(?:\/(\d+))?$/i.exec(href.trim());
  return match ? { id: match[1].toLowerCase(), version: Number(match[2] ?? 1) } : null;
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
  let type = "";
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
    type = result.resource.media_type;
    const binary = atob(result.content_base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    parts.push(bytes);
    offset += bytes.length;
    if (!bytes.length || offset >= result.resource.size) break;
  }
  return new Blob(parts, { type });
}

function remember(key: string, value: Promise<string>, cache: Map<string, Promise<string>>) {
  cache.set(key, value);
  order.push(key);
  if (order.length <= CACHE_LIMIT) return;
  const oldest = order.shift();
  if (!oldest) return;
  const stale = urls.get(oldest);
  urls.delete(oldest);
  texts.delete(oldest);
  void stale?.then((url) => URL.revokeObjectURL(url)).catch(() => {});
}

export function loadResourceUrl(ref: ResourceReference) {
  const key = resourceKey(ref);
  const cached = urls.get(key);
  if (cached) return cached;
  const promise = fetchBlob(ref)
    .then((blob) => URL.createObjectURL(blob))
    .catch((error) => {
      // 失败不留在缓存里，重试仍会重新读取。
      urls.delete(key);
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
    texts.delete(key);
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
  const [state, setState] = useState<{ url?: string; error?: string }>({});
  useEffect(() => {
    if (!ref) return;
    let active = true;
    setState({});
    void loadResourceUrl(ref)
      .then((url) => {
        if (active) setState({ url });
      })
      .catch((error: Error) => {
        if (active) setState({ error: error.message || "资源当前不可读取。" });
      });
    return () => {
      active = false;
    };
  }, [ref?.id, ref?.version]);
  return state;
}

export function useResourceText(ref: ResourceReference | null) {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    if (!ref) return;
    let active = true;
    setState({});
    void loadResourceText(ref)
      .then((text) => {
        if (active) setState({ text });
      })
      .catch((error: Error) => {
        if (active) setState({ error: error.message || "资源当前不可读取。" });
      });
    return () => {
      active = false;
    };
  }, [ref?.id, ref?.version]);
  return state;
}


/** 给不透明沙箱内的演示测量图和控件。父页面只接受有界的像素高度。 */
const visualSizeScript = `<script>(function(){
  function start(){
    function measure(){
      var bottom=0;
      document.querySelectorAll("svg,canvas,input[type=range]").forEach(function(el){
        var rect=el.getBoundingClientRect();
        if(rect.width>0 && rect.height>0) bottom=Math.max(bottom,rect.bottom+window.scrollY);
      });
      if(bottom>0) parent.postMessage({type:"yunyi.visual-size",height:Math.ceil(bottom+16)},"*");
    }
    measure();
    new ResizeObserver(measure).observe(document.body);
    window.addEventListener("load",measure,{once:true});
    window.addEventListener("resize",measure);
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();
})();</script>`;

/** 保留文档模式，在页面运行前装好查看状态和可选的尺寸通知。 */
export function injectViewParams(html: string, params: Record<string, unknown>, inline = false) {
  let script = inline ? visualSizeScript : "";
  if (params && Object.keys(params).length) {
    const payload = JSON.stringify(params).replace(/</g, "\\u003c");
    script += `<script>(function(){var params=${payload};` +
      `function restore(){window.postMessage({type:"yunyi.restore",params:params},"*")}` +
      `if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",restore,{once:true})}` +
      `else{restore()}})();</script>`;
  }
  if (!script) return html;
  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (head) => head + script);
  }
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0];
  return doctype ? doctype + script + html.slice(doctype.length) : script + html;
}
