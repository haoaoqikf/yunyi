import { Disclosure } from "./design-system/components/Disclosure";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, errorText, type Task as Delegation, type TimelineData } from "./client";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import "./workspace-history.css";

const labels = {
  waiting: "等待响应", running: "进行中", confirmation: "等待确认",
  completed: "已完成", stopped: "已停止", interrupted: "已中断", failed: "未完成",
};
type Shared = { id: string; title: string; state: keyof typeof labels; detail: string };
type Task = Shared & (
  { kind: "reply"; question: number } |
  { kind: "analysis"; analysis: number; revision: number } |
  { kind: "background"; task: string; runKey: string } |
  { kind: "delegation"; delegation: number }
);
type Board = { active: Task[]; recent: Task[] };
const empty: Board = { active: [], recent: [] };

export function taskBoardIntent(text: string) {
  const words = text.trim().replace(/[。！!？?]+$/, "");
  return /^(?:请(?:帮我)?|帮我|给我)?\s*(?:(?:打开|显示|查看|看看|看一下)\s*(?:我的|当前的|当前)?\s*(?:任务面板|任务进度|后台任务|任务列表|持续观察|任务)|(?:看看|看一下|查看)?\s*(?:我)?(?:现在)?(?:还有|有)哪些任务(?:还)?在跑|(?:看(?:看|一下)?|查(?:看)?)(?:是否有|有没有)(?:任务|事项)需要(?:我)?处理|(?:我|现在)?在盯什么)$/.test(words);
}

export function WorkspaceTasks({ online, observations, delegations, showObservations, onReconnect, onReply, onAnalysis, onDelegation }: {
  online: boolean; onReconnect: () => void; showObservations: boolean;
  observations: NonNullable<TimelineData["background"]>;
  delegations: Delegation[];
  onReply: (question: number) => void;
  onAnalysis: (id: number) => void;
  onDelegation: (id: number) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  const [observationsOpen, setObservationsOpen] = useState(showObservations);
  useEffect(() => { setObservationsOpen(showObservations); }, [showObservations]);
  const [board, setBoard] = useState<Board>(empty);
  const [fresh, setFresh] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [stopNotice, setStopNotice] = useState("");
  const [stopping, setStopping] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    mounted.current = true;
    title.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!online) { setFresh(false); return; }
    let active = true, timer: number | undefined;
    async function poll() {
      try {
        const { taskBoard } = await call<{ taskBoard: Board }>("runs.overview");
        if (active) {
          setBoard(taskBoard); setFresh(true); setLoaded(true); setNotice("");
          setStopping(current => {
            const running = new Set(taskBoard.active.map(item => item.id));
            return new Set([...current].filter(id => running.has(id)));
          });
        }
      } catch (e) {
        if (active) { setFresh(false); setNotice(errorText(e)); }
      } finally {
        if (active) timer = window.setTimeout(() => void poll(), 700);
      }
    }
    void poll();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [online, refresh]);

  async function stop(task: Task) {
    if (!online || !fresh || stopping.has(task.id) || task.kind === "delegation") return;
    setStopNotice("");
    setStopping(current => new Set(current).add(task.id));
    let accepted = false;
    try {
      if (task.kind === "analysis") {
        const result = await call<{ applied: boolean }>("workbench.update", {
          id: task.analysis, version: task.revision, action: "stop",
        });
        accepted = result.applied;
      } else {
        const result = task.kind === "reply"
          ? await call<{ requested: boolean }>("chat.stop", { question: task.question })
          : await call<{ requested: boolean }>("background.stop_run", { task: task.task, run: task.runKey });
        accepted = result.requested;
      }
      if (mounted.current && !accepted) setStopNotice("此任务状态已变化，正在刷新。");
    } catch (e) {
      if (mounted.current) setStopNotice(errorText(e));
    } finally {
      if (mounted.current) {
        if (!accepted) setStopping(current => new Set([...current].filter(id => id !== task.id)));
        setRefresh(value => value + 1);
      }
    }
  }

  const delegated = delegations.flatMap((task): Task[] =>
    task.state === "等待确认" || task.state === "执行中" ? [{
      id: `delegation-${task.id}`, kind: "delegation", delegation: task.id, title: task.goal,
      state: task.state === "等待确认" ? "confirmation" : "running", detail: "委托任务",
    }] : []);
  const active = [...board.active, ...delegated];
  const confirmations = active.filter(task => task.state === "confirmation");
  const running = active.filter(task => task.state !== "confirmation");
  const problems = board.recent.filter(task => task.state === "failed" || task.state === "interrupted");
  const scheduled = observations.filter(task => task.state !== "已停止");
  const ready = online && fresh && loaded;
  function row(task: Task) {
    const action = task.kind === "reply" ? () => onReply(task.question)
      : task.kind === "analysis" ? () => onAnalysis(task.analysis)
      : task.kind === "delegation" ? () => onDelegation(task.delegation) : null;
    return <li key={task.id} data-task-id={task.id}>
      <div className="workspace-task-info">
        <strong>{task.title}</strong>
        <small data-state={task.state}>{task.state === "confirmation" ? task.detail || labels[task.state] : labels[task.state] + (task.detail ? ` · ${task.detail}` : "")}</small>
      </div>
      <div className="workspace-task-actions">
        {task.kind !== "delegation" && (task.state === "running" || task.state === "waiting") && <Button variant="quiet"
          disabled={!ready || stopping.has(task.id)} onClick={() => void stop(task)}>
          {stopping.has(task.id) ? "正在停止…" : "停止"}
        </Button>}
        {action && <Button variant={task.state === "confirmation" ? "default" : "quiet"}
          data-purpose={task.state === "confirmation" ? "commit" : undefined} onClick={action}>
          {task.state === "confirmation" ? "查看待确认事项" : task.kind === "analysis" ? "打开分析" : "查看原问题"}
        </Button>}
      </div>
    </li>;
  }

  return <section className="workspace-utility workspace-tasks" aria-label="任务">
    <div className="utility-reading">
      <header className="task-page-heading">
        <p className="utility-kicker">任务</p>
        {ready && !active.length && !problems.length && <span className="task-quiet-mark"><Icon name="check" size="toolbar" /></span>}
        <h2 ref={title} tabIndex={-1}>
          {!ready ? "任务状态" : confirmations.length ? `有 ${confirmations.length} 件事等你确认`
            : problems.length ? "有任务未完成" : running.length ? `${running.length} 件正在处理` : "没有需要你处理的事"}
        </h2>
        {ready && !active.length && !problems.length && <p className="utility-kicker">没有待确认或运行中的任务。</p>}
      </header>
      {!online ? <p role="status">本地核心未连接，无法读取实时状态。 <Button variant="quiet" onClick={onReconnect}>重新连接</Button></p>
        : notice ? <p role="status">暂时无法读取实时状态：{notice}</p>
        : !loaded ? <p role="status">正在读取任务状态…</p> : null}
      {stopNotice && <p role="status">{stopNotice}</p>}
      <section className="workspace-task-group" aria-label="当前任务">
        {confirmations.length > 0 && <div className="workspace-task-attention"><h3>待确认</h3><ul>{confirmations.map(row)}</ul></div>}
        {running.length > 0 && <div className="workspace-task-running"><h3>正在运行</h3><ul>{running.map(row)}</ul></div>}
      </section>
      {problems.length > 0 && <section className="workspace-task-group workspace-task-problems" aria-label="未完成任务">
        <h3>未完成</h3><ul>{problems.slice(0, 3).map(row)}</ul>
      </section>}
      {(loaded || scheduled.length > 0) && <div className="workspace-task-archive">
        <Disclosure open={observationsOpen} onOpenChange={setObservationsOpen} indicator={false} label={<><span aria-hidden="true">›</span>持续观察 <small>{scheduled.length} 项</small></>}>
          {scheduled.length ? <ul>{scheduled.map(task => <li key={task.id}>
            <div className="workspace-task-info"><strong>{task.name}</strong><small>
              {task.blocked ? "等待授权" : task.state}
              {task.due && ` · 下次 ${new Date(task.due).toLocaleString("zh-CN")}`}
            </small></div>
            {task.source !== null && <Button variant="quiet" onClick={() => onReply(task.source!)}>查看规则</Button>}
          </li>)}</ul> : <p>没有持续观察。</p>}
        </Disclosure>
        <Disclosure indicator={false} label={<><span aria-hidden="true">›</span>近期记录 <small>{board.recent.length} 项</small></>}>
          <section aria-label="近期运行">{board.recent.length ? <ul>{board.recent.map(row)}</ul> : <p>还没有运行记录。</p>}</section>
        </Disclosure>
      </div>}
    </div>
  </section>;
}
