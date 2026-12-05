import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, errorText } from "./client";
import { Button } from "./design-system/components/Button";
import { IconButton } from "./design-system/components/IconButton";
import { useNativeDialog } from "./design-system/components/useNativeDialog";
import "./workspace-history.css";

const labels = {
  waiting: "等待响应", running: "进行中", confirmation: "等待确认",
  completed: "已完成", stopped: "已停止", interrupted: "已中断", failed: "未完成",
};
type Shared = { id: string; title: string; state: keyof typeof labels; detail: string };
type Task = Shared & (
  { kind: "reply"; question: number } |
  { kind: "analysis"; analysis: number; revision: number } |
  { kind: "background"; task: string; runKey: string }
);
type Board = { active: Task[]; recent: Task[] };
const empty: Board = { active: [], recent: [] };

export function taskBoardIntent(text: string) {
  return /^(?:请(?:帮我)?|帮我)?\s*(?:打开\s*(?:任务面板|任务进度|后台任务)|查看\s*后台任务)[。！!]*$/.test(text.trim());
}

export function WorkspaceTasks({ online, onReconnect, onClose, onReply, onAnalysis }: {
  online: boolean; onReconnect: () => void; onClose: () => void;
  onReply: (question: number) => void; onAnalysis: (id: number) => void;
}) {
  const dialog = useNativeDialog();
  const close = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const [board, setBoard] = useState<Board>(empty);
  const [fresh, setFresh] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [stopNotice, setStopNotice] = useState("");
  const [stopping, setStopping] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    mounted.current = true;
    close.current?.focus();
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
    if (!online || !fresh || stopping.has(task.id)) return;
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

  function group(title: string, items: Task[], emptyText: string) {
    return <section className="workspace-task-group" aria-label={title}>
      <h3>{title}</h3>
      {items.length ? <ul>{items.map(task => <li key={task.id} data-task-id={task.id}>
        <div className="workspace-task-info">
          <strong title={task.title}>{task.title}</strong>
          <small data-state={task.state}>{labels[task.state]}{task.detail && ` · ${task.detail}`}</small>
        </div>
        <div className="workspace-task-actions">
          {(task.state === "running" || task.state === "waiting") && <Button variant="quiet"
            disabled={!online || !fresh || stopping.has(task.id)} onClick={() => void stop(task)}>
            {stopping.has(task.id) ? "正在停止…" : "停止"}
          </Button>}
          {task.kind === "reply" && <Button variant="quiet" onClick={() => onReply(task.question)}>查看原问题</Button>}
          {task.kind === "analysis" && <Button variant="quiet" onClick={() => onAnalysis(task.analysis)}>打开分析</Button>}
        </div>
      </li>)}</ul> : loaded && <p>{emptyText}</p>}
    </section>;
  }

  return <dialog ref={dialog} className="workspace-history workspace-tasks" aria-label="任务面板" onCancel={event => {
    event.preventDefault(); onClose();
  }}>
    <header><h2>任务面板</h2><IconButton ref={close} icon="close" label="关闭任务面板" onClick={onClose} /></header>
    <div className="history-scroll">
      {!online ? <p role="status">本地核心未连接，无法读取实时状态。 <Button variant="quiet" onClick={onReconnect}>重新连接</Button></p>
        : notice ? <p role="status">暂时无法读取实时状态：{notice}</p>
        : !loaded ? <p role="status">正在读取任务状态…</p> : null}
      {stopNotice && <p role="status">{stopNotice}</p>}
      {group("当前任务", board.active, "当前没有运行中或待确认的任务。")}
      {group("近期运行", board.recent, "还没有运行记录。")}
    </div>
  </dialog>;
}
