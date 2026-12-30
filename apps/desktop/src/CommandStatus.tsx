import type { ChatMessage, ReplySnapshot } from "./contracts/conversation";
import {useCallback, useEffect, useState, useSyncExternalStore} from "react";
import {Button} from "./design-system/components/Button";
import {FeedbackLabel, ProgressPulse} from "./design-system/SurfaceMotion";
import {replyHasContent, type ReplyStream} from "./StreamingReply";

type Props = {
  stream:ReplyStream; question?:number; step?:string; local?:{label:string;cancel:()=>void};
  sending:boolean; count:number; online:boolean; waiting:boolean; background?:string;
  onStop:(question:number)=>Promise<boolean>; onTasks:()=>void; onBackground:(id:string)=>void;
};

export function presentableReply(message?:ChatMessage) {
  return replyHasContent(message && {body:message.body,components:message.detail.components,resources:message.resources});
}

function stageLabel(frame?:ReplySnapshot|null) {
  return frame?.stage === "reading_web" ? "正在查网页"
    : frame?.stage === "summarizing_web" ? "正在整理答案"
    : frame?.resources?.some(resource=>resource.kind === "web" && resource.inline_visual) ? "预览已就绪"
    : frame?.stage === "preview_ready" ? "正在准备预览"
    : frame?.stage === "generating_web" ? "正在生成网页"
    : replyHasContent(frame) ? "正在生成内容" : "正在处理";
}

export function CommandStatus({stream,question,step,local,sending,count,online,waiting,background,onStop,onTasks,onBackground}:Props) {
  const [stopping,setStopping]=useState<number>();
  const [backgroundVisible,setBackgroundVisible]=useState<string>();
  const [backgroundFocused,setBackgroundFocused]=useState(false);
  useEffect(()=>setBackgroundVisible(background),[background]);
  useEffect(()=>{ if (stopping !== question) setStopping(undefined); },[question,stopping]);
  const label=useSyncExternalStore(
    useCallback((notify:()=>void)=>question === undefined ? ()=>{} : stream.subscribe(question,notify),[stream,question]),
    useCallback(()=>stageLabel(question === undefined ? undefined : stream.read(question)),[stream,question]),
  );
  const phaseIsAuthoritative = label === "正在查网页" || label === "正在整理答案" || label === "预览已就绪";
  const active=online && Boolean(local || sending || question !== undefined || count > 0);
  const showBackground=online && !active && backgroundVisible;
  useEffect(()=>{
    if (!showBackground) setBackgroundFocused(false);
  },[showBackground]);
  const pauseBackgroundTimer=Boolean(showBackground) && backgroundFocused;
  useEffect(()=>{
    if (!backgroundVisible || pauseBackgroundTimer) return;
    const timer=window.setTimeout(()=>setBackgroundVisible(undefined),8000);
    return ()=>clearTimeout(timer);
  },[backgroundVisible,pauseBackgroundTimer]);
  const canStop=active && !waiting && !local && question !== undefined;
  async function stop(id:number) {
    setStopping(id);
    if (!await onStop(id)) setStopping(undefined);
  }
  return <div className="command-status" role="group" data-active={active || showBackground ? true : undefined}
    data-executing={active || undefined} aria-label="指令状态">
    <span className="command-status-label" role="status">
      {active ? <>
        {!waiting && <ProgressPulse />}
        <FeedbackLabel value={local?.label ?? (waiting ? "等待确认" : stopping !== undefined ? "正在停止" : count > 1 ? `${count} 项正在处理` : phaseIsAuthoritative || !step ? label : "正在"+step)} />
      </> : showBackground ? "已交给后台" : null}
    </span>
    <span className="command-status-actions">
      {showBackground && <Button variant="quiet" onFocus={()=>setBackgroundFocused(true)}
        onBlur={()=>setBackgroundFocused(false)}
        onClick={()=>{setBackgroundVisible(undefined);onBackground(showBackground);}}>查看进度</Button>}
      {active && local && <Button variant="quiet" onClick={local.cancel}>停止</Button>}
      {canStop && <Button variant="quiet" disabled={stopping !== undefined} onClick={()=>void stop(question)}>停止</Button>}
      {active && count > 1 && <Button variant="quiet" onClick={onTasks}>查看任务</Button>}
    </span>
  </div>;
}
