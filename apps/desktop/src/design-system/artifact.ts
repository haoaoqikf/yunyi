import tokens from "./tokens.css?raw";
import styles from "./artifact.css?raw";
import { subscribeAppearance } from "./appearance";

type Appearance = "light" | "dark";
export function artifactAppearance(): Appearance {
  const selected = document.documentElement.dataset.appearance;
  return selected === "dark" || (selected !== "light" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
}

// All CSS is app-owned, static and packaged locally. No model or host data is
// interpolated except the two enumerated appearance values. The guest receives
// no capabilities, secrets or host command channel.
export function injectArtifactDesign(html: string, appearance: Appearance) {
  const runtime = `<style data-yunyi-design="1">${tokens}\n${styles}</style><script>(function(){
    var root=document.documentElement;
    root.dataset.appearance=${JSON.stringify(appearance)};
    function color(name){
      if(typeof name!=="string" || !/^--(?:data-[a-z0-9-]+|ink|muted|accent|content-prose|success|warning|answer-adverse-ink|answer-title-ink|figure-surface|surface|canvas)$/.test(name)) return getComputedStyle(root).color;
      var probe=document.createElement("span");probe.hidden=true;
      probe.style.color="var("+name+")";probe.style.forcedColorAdjust="none";
      (document.body||root).appendChild(probe);
      var value=getComputedStyle(probe).color;probe.remove();return value;
    }
    Object.defineProperty(window,"yunyiDesign",{value:Object.freeze({color:color,get appearance(){return root.dataset.appearance;}})});
    window.addEventListener("message",function(event){
      var data=event.data;
      if(event.source!==parent || !data || data.type!=="yunyi.appearance" || (data.appearance!=="light" && data.appearance!=="dark"))return;
      if(root.dataset.appearance===data.appearance)return;
      root.dataset.appearance=data.appearance;
      window.dispatchEvent(new Event("yunyi:theme"));
    });
    ["(forced-colors: active)","(prefers-reduced-motion: reduce)"].forEach(function(query){
      matchMedia(query).addEventListener("change",function(){window.dispatchEvent(new Event("yunyi:theme"));});
    });
  })();</script>`;
  if (/<head(?:\s[^>]*)?>/i.test(html)) return html.replace(/<head(?:\s[^>]*)?>/i, head => head + runtime);
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0];
  return doctype ? doctype + runtime + html.slice(doctype.length) : runtime + html;
}

export function syncArtifactAppearance(frame: HTMLIFrameElement | null) {
  frame?.contentWindow?.postMessage({type:"yunyi.appearance", appearance:artifactAppearance()}, "*");
}
export function observeArtifactAppearance(frame: () => HTMLIFrameElement | null) {
  return subscribeAppearance(() => syncArtifactAppearance(frame()));
}
