import type { WebEvidence } from "../contracts/conversation";
import { Disclosure } from "../design-system/components/Disclosure";
import { Button } from "../design-system/components/Button";
import { call } from "../client";
import { useState } from "react";
import { WebLink } from "../webLink";

const webReasonLabels = {
  dns: "域名解析失败",
  timeout: "读取超时",
  denied: "站点拒绝访问",
  "rate-limited": "站点限制访问频率",
  "unsupported-content": "网页没有可读取的正文",
  deferred: "本轮未继续读取",
  other: "未完成读取",
} as const;

type SourceRetry = {status: "loading" | "error" | "read" | keyof WebEvidence["reasons"];
  url?: string; title?: string; excerpt?: string};

function SourceRetryRow({messageId,index,target}: {messageId: number; index: number; target: string}) {
  const [result,setResult] = useState<SourceRetry>();
  let source: URL;
  try { source = new URL(target); } catch { return null; }
  const pending = result?.status === "loading";
  const recovered = result?.status === "read";
  return <li className="web-evidence-retry">
    <span title={target}>{source.hostname}{source.pathname === "/" ? "" : source.pathname}</span>
    {!recovered && <Button type="button" variant="quiet" disabled={pending ||
      result?.status === "denied" || result?.status === "unsupported-content" || result?.status === "rate-limited"}
      onClick={()=>{
        setResult({status:"loading"});
        void call<SourceRetry>("chat.retry_web_source", {id:messageId, index}).then(setResult,()=>setResult({status:"error"}));
      }}>{pending ? "正在重读…" : "重读此来源"}</Button>}
    {result && !pending && <div role="status">
      {recovered ? <>
        <p>{result.url ? <WebLink href={result.url}>{result.title}</WebLink> : result.title} · 补读成功，原回答和图表未改动</p>
        {result.excerpt && <p>{result.excerpt}</p>}
      </> : (webReasonLabels[result.status as keyof typeof webReasonLabels] ?? "这次未能读取，请稍后再试")}
    </div>}
  </li>;
}

export function WebEvidenceStatus({ evidence, messageId, recheck }: {evidence?: WebEvidence; messageId?: number; recheck?: string[]}) {
  if (!evidence || evidence.unavailable < 1) return null;
  const label = evidence.verified === 0
    ? `未核实到来源，${evidence.unavailable} 个网页未读到`
    : `核实 ${evidence.verified} 个来源，另 ${evidence.unavailable} 个网页未读到`;
  return (
    <Disclosure className="web-evidence-status" label={label} triggerLabel={label}>
      <ul className="web-evidence-reasons" aria-label="未读到的原因">
        {Object.entries(webReasonLabels).map(([reason, label]) => {
          const count = evidence.reasons[reason as keyof typeof webReasonLabels];
          return count ? <li key={reason}>{label}：{count} 个</li> : null;
        })}
      </ul>
      {messageId && recheck?.length ? <ul className="web-evidence-reasons" aria-label="可单独重读的来源">
        {recheck.map((target,index) =>
          <SourceRetryRow key={`${messageId}:${target}`} messageId={messageId} index={index} target={target}/>)}
      </ul> : null}
    </Disclosure>
  );
}
