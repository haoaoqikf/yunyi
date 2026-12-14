import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, errorText, type ChatMessage, type ReplySnapshot, type ResourceReference } from "./client";
import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
import { ResultBlocks } from "./design-system/components/ResultBlocks";
import { MessageContent, ReplyStream, withPendingReplies } from "./StreamingReply";
import { toolLabel } from "./RunSurface";
import { readExecutionLocation, rememberExecutionLocation } from "./workspaceStartup";
import "./workspace-execution.css";

const stateLabels: Readonly<Record<string, string>> = {
  waiting: "等待响应", running: "进行中", confirmation: "等待确认", completed: "已完成",
  stopped: "已停止", interrupted: "已中断", failed: "未完成",
};
const live = new Set(["waiting","running"]);
const ignore = () => {};
type Step = {seq:number;title:string;state:string;summary?:string};
type Progress = {question:number;run:number|null;state:string;steps:Step[]};
export type WorkScene = {root:number;title:string;messages:ChatMessage[];progress:Progress[];streams:ReplySnapshot[]};

export function executionIntent(text: string) {
  return /^(?:请(?:帮我)?|帮我)?\s*(?:继续|打开|查看|回到)(?:当前|这个|刚才的)?工作现场[。！!]?$/.test(text.trim());
}

export function WorkspaceExecution({question, online, visible, revision, stream, initial, onOpen, onLocate, onStop}: {
  question:number; online:boolean; visible:boolean; revision:unknown; stream:ReplyStream; initial?: WorkScene;
  onOpen:(resource:ResourceReference, trigger?:HTMLElement|null)=>void; onLocate:(id:number)=>void;
  onStop:(question:number)=>void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const seeded = useRef(Boolean(initial));
  const [scene, setScene] = useState(initial);
  const [failure, setFailure] = useState("");
  const [selection, setSelection] = useState<number | undefined>(() => initial ? readExecutionLocation()?.selection : undefined);
  const request = useRef(0);
  const timer = useRef<number|undefined>(undefined);
  const busy = useRef(false);
  const queued = useRef(false);
  const controller = useRef(0);
  const observedRevision = useRef(revision);
  const load = useCallback(async ():Promise<void> => {
    if (!online) return;
    if (busy.current) { queued.current = true; return; }
    busy.current = true;
    const lifetime = controller.current;
    const ticket = ++request.current;
    const revision = stream.revision;
    try {
      const {workScene} = await call<{workScene:WorkScene}>("runs.inspect",{question});
      if (ticket !== request.current) return;
      stream.reconcile({messages:workScene.messages,streams:workScene.streams,items:[],memories:[],tasks:[]}, revision);
      setScene(workScene);
      setFailure("");
    } catch (error) {
      if (ticket === request.current) setFailure(errorText(error));
    } finally {
      if (lifetime === controller.current) {
        busy.current = false;
        if (queued.current) {
          queued.current = false;
          timer.current = window.setTimeout(() => {timer.current = undefined; void load();}, 52);
        }
      }
    }
  },[online,question,stream]);
  useLayoutEffect(() => { if (!initial) title.current?.focus({preventScroll:true}); }, [initial]);
  useEffect(() => {
    controller.current++;
    if (!seeded.current) void load();
    seeded.current = false;
    return () => {
      controller.current++;
      request.current++;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      busy.current = false;
      queued.current = false;
    };
  },[load]);
  useEffect(() => {
    if (!online || observedRevision.current === revision) return;
    observedRevision.current = revision;
    if (timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {timer.current = undefined; void load();}, 52);
  },[revision, online, load]);
  const root = scene?.root;
  useEffect(() => {
    if (root === undefined) return;
    const location = readExecutionLocation();
    setSelection(location?.question === root ? location.selection : undefined);
    // Manual entry can target a linked round; record its authoritative root.
    if (location?.question === question && question !== root && location.resume) rememberExecutionLocation(root,true);
  },[root,question]);
  function select(id?:number) {
    setSelection(id);
    if (root !== undefined) rememberExecutionLocation(root,true,id);
  }

  const questions = useMemo(() => scene?.messages.filter(m => m.role === "用户") ?? [],[scene]);
  const projected = useMemo(() => withPendingReplies(scene?.messages ?? []),[scene]);
  const progress = new Map(scene?.progress.map(status => [status.question,status]));
  const sources = [...new Map(questions.flatMap(m => m.resources ?? []).map(r => [r.id+"/"+r.version,r])).values()];
  const latest = questions.at(-1);
  const failed = new Set(["failed","interrupted","stopped"]);
  const newestFailed = latest && failed.has(progress.get(latest.id)?.state ?? "");
  const lastCompleted = newestFailed ? [...questions].reverse().find(m => progress.get(m.id)?.state === "completed") : undefined;
  const selected = questions.find(m => m.id === selection) ?? lastCompleted ?? latest;
  const answer = selected ? projected.find(m => m.reply_to === selected.id) : undefined;
  const page = <section className="execution-results" aria-label="当前成果">
    <header><h2>当前成果</h2>{selected && selected.id !== latest?.id && <span className="execution-version-label">{selection ? "历史轮次" : "保留上一份可用成果"}</span>}</header>
    {selected && selected.id !== scene?.root && <p className="execution-subtitle">{selected.body}</p>}
    {answer ? <MessageContent key={selected?.id} message={answer} stream={stream} onGrow={ignore}
      visible={visible} resources={answer.resources} onOpen={onOpen} />
      : <p className="execution-subtitle" role="status">{selected?.detail.error || "成果准备好后会显示在这里。"}</p>}
    {sources.length > 0 && <section className="execution-sources" aria-label="已登记材料">
      <h3>已登记材料</h3><ul>{sources.map(ref => <li key={ref.id+"/"+ref.version}>
        <Button variant="quiet" onClick={event=>onOpen(ref,event.currentTarget)}>{ref.name}</Button>
      </li>)}</ul>
    </section>}
    <Disclosure className="execution-history" label="成果轮次与版本">
      {selection !== undefined && <Button variant="quiet" onClick={()=>select()}>跟随最新成果</Button>}
      <ul>{[...questions].reverse().map((m,index) => <li key={m.id}>
        <Button variant="quiet" className="execution-history-item" aria-pressed={selected?.id===m.id}
          onClick={()=>select(index===0&&!newestFailed?undefined:m.id)}>
          <span>{m.id===scene?.root?"原任务":m.body}</span><small>{stateLabels[progress.get(m.id)?.state ?? "interrupted"]}</small>
        </Button>
      </li>)}</ul>
    </Disclosure>
  </section>;
  const work = <section className="execution-progress" aria-label="工作进度">
    <h2>进度</h2>
    <ul>{questions.map(m => {
      const item = progress.get(m.id);
      const state = item?.state ?? "waiting";
      return <li key={m.id} data-execution-question={m.id}>
        <div className="execution-step-heading">
          <div><strong>{m.id === scene?.root ? "原任务" : m.body}</strong><p>{stateLabels[state] ?? "状态待核对"}</p></div>
          {live.has(state) && <Button variant="quiet" disabled={!online} onClick={()=>onStop(m.id)}>停止</Button>}
          {state === "confirmation" && <Button variant="quiet" disabled={!online} onClick={()=>onLocate(m.id)}>查看待确认事项</Button>}
        </div>
        {Boolean(item?.steps.length) && <Disclosure label={`查看执行步骤（${item?.steps.length}）`}>
          <ol>{item?.steps.map(step => <li key={step.seq}><span>{toolLabel(step.title)} · {step.state}</span>
            {step.summary && <small>{step.summary}</small>}</li>)}</ol>
        </Disclosure>}
      </li>;
    })}</ul>
  </section>;

  return <section className="workspace-root-view execution-scene" aria-label="工作现场" data-execution-root={root}
    aria-busy={online && !scene && !failure}>
    <header className="execution-heading"><div>
      <p>工作现场</p><h1 ref={title} tabIndex={-1}>{scene?.title || "正在读取任务"}</h1>
    </div>{scene && <Button variant="quiet" onClick={()=>onLocate(selected?.id ?? scene.root)}>查看原问题</Button>}</header>
    {!online && <p role="status">已保留工作现场。重新连接后刷新进度。</p>}
    {failure && <p role="status">{failure} <Button variant="quiet" onClick={()=>void load()}>重试</Button></p>}
    {scene && <ResultBlocks arrangement="compare" blocks={[{key:"outcomes",content:page},{key:"progress",content:work}]} />}
  </section>;
}
