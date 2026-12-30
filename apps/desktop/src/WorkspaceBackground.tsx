import type { BackgroundDetail, BackgroundTask } from "./contracts/background";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, errorText } from "./client";
import { Button } from "./design-system/components/Button";
import { Disclosure } from "./design-system/components/Disclosure";
import "./workspace-history.css";
import "./workspace-background.css";

export function backgroundBoardIntent(text: string) {
  return /^(?:请(?:帮我)?|帮我|给我)?\s*(?:(?:打开|显示|查看|看看|看一下)\s*(?:我的|当前的|当前)?\s*(?:后台任务(?:列表|工作台)?|定时任务|持续观察)|(?:我)?(?:现在)?在盯什么|(?:我)?(?:现在)?有(?:哪些|什么)后台任务)$/
    .test(text.trim().replace(/[。！!？?]+$/, ""));
}

const displayTime = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});
function parsedTime(value?: string | null) {
  if (!value) return undefined;
  const date = new Date(/^\d{4}-\d\d-\d\d \d/.test(value) ? value.replace(" ", "T") + "Z" : value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}
function time(value?: string | null) {
  const date = parsedTime(value);
  return date ? displayTime.format(date) : "";
}

function plan({ schedule }: BackgroundTask) {
  if (schedule.kind === "once") return "仅一次";
  if (schedule.kind === "daily") return `每天 ${schedule.time} · ${schedule.zone}`;
  const n = schedule.seconds;
  return n % 3600 === 0 ? `每 ${n / 3600} 小时` : n % 60 === 0 ? `每 ${n / 60} 分钟` : `每 ${n} 秒`;
}

const deliveryLabel = { silent: "仅记录", conversation: "写入对话", notification: "系统通知" };
const stageLabel: Record<string,string> = {schedule:"调度",launch:"启动",execute:"执行",decode:"解码",parse:"解析",validate:"校验",deliver:"投递",complete:"完成"};
const deliveryStateLabel: Record<string,string> = {not_delivered:"未投递",pending:"待投递",delivered:"已投递",duplicate:"已去重",silent:"仅记录",evaluated:"已按观察规则处理"};
const observationLabel: Record<string, string> = {
  opened: "检测到异常", ongoing: "异常持续", recovered: "已恢复", unchanged: "无变化", stale: "旧采样（未生效）",
};
function facts(event: BackgroundDetail["observations"][number]) {
  const memory = event.source === "local-device" && ["memory", "physical-memory"].includes(event.subject);
  return Object.entries(event.facts).map(([key, value]) => {
    if (memory && typeof value === "number" && (key === "usage_percent" || key === "threshold_percent"))
      return `${key === "usage_percent" ? "当前使用率" : "阈值"}：${value}%`;
    return `${key}：${value === null ? "未提供" : String(value)}`;
  }).join("；");
}

function reported(raw?: string | null) {
  if (!raw) return "";
  try {
    const value = JSON.parse(raw);
    return ["conversation", "notification"].includes(value?.kind) && typeof value.text === "string"
      ? value.text.trim() : "";
  } catch { return ""; }
}

function RunReport({ raw }: { raw?: string | null }) {
  const [expanded,setExpanded] = useState(false);
  const full = reported(raw);
  if (!full) return null;
  const compact = Array.from(full.replace(/\s+/g, " "));
  if (compact.length <= 180) return <p>{full}</p>;
  return <>
    {!expanded && <p>{compact.slice(0, 180).join("")}…</p>}
    <Disclosure label="查看完整运行结果" open={expanded} onOpenChange={setExpanded}>
      <p className="background-full-result">{full}</p>
    </Disclosure>
  </>;
}

type Action = "run" | "pause" | "resume" | "stop";
export function WorkspaceBackground({ online, tasks, initial, canEdit, onEdit, onReply, onReconnect, onRefresh }: {
  online: boolean; tasks: BackgroundTask[]; initial?: string; canEdit: boolean;
  onEdit: (task: BackgroundTask) => void; onReply: (id: number) => void;
  onReconnect: () => void; onRefresh: () => Promise<unknown>;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  const [selected, setSelected] = useState(initial ?? "");
  const [detail, setDetail] = useState<BackgroundDetail>();
  const [notice, setNotice] = useState("");
  const [readError, setReadError] = useState("");
  const [request, setRequest] = useState(0);
  const [pending, setPending] = useState<{ id: string; mode: Action }>();
  const claim = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    title.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!online || !selected) return;
    let alive = true;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const result = await call<BackgroundDetail>("background.get", { id: selected });
        if (alive) { setDetail(result); setReadError(""); }
      } catch (e) {
        if (alive) setReadError(errorText(e));
      } finally {
        if (alive) timer = window.setTimeout(() => void poll(), 1800);
      }
    };
    void poll();
    return () => { alive = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [online, selected, request]);

  async function act(task: BackgroundTask, action: Action) {
    if (!online || claim.current || task.blocked && action !== "pause" && action !== "stop") return;
    claim.current = true;
    setPending({ id: task.id, mode: action });
    setNotice("");
    try {
      await call("background.action", { id: task.id, action, revision: task.revision });
      if (mounted.current) setNotice(action === "run" ? "已提交运行请求。"
        : action === "pause" ? "任务已暂停。" : action === "stop" ? "任务已停止。" : "任务已恢复。");
    } catch (error) {
      if (mounted.current) setNotice(errorText(error));
    } finally {
      try {
        await onRefresh();
      } catch (error) {
        if (mounted.current) setNotice(errorText(error));
      } finally {
        claim.current = false;
        if (mounted.current) { setPending(undefined); setRequest(value => value + 1); }
      }
    }
  }

  const visible = [...tasks].sort((a, b) => Number(a.state === "已停止") - Number(b.state === "已停止"));
  const current = detail?.id === selected ? detail : undefined;
  return <section className="workspace-utility workspace-tasks background-workspace" aria-label="后台任务">
    <div className="utility-reading">
      <header className="task-page-heading">
        <h2 ref={title} tabIndex={-1}>后台任务</h2>
        <p className="utility-kicker">查看你交办的定时任务和监控。返回对话不会停止它们。</p>
      </header>
      {!online && <p role="status">本地核心未连接，任务状态可能不是最新。 <Button variant="quiet" onClick={onReconnect}>重新连接</Button></p>}
      {notice && <p role="status">{notice}</p>}
      {!visible.length && online && <p className="utility-kicker">还没有后台任务。可以在对话中说「每天 9 点整理一份简报」。</p>}
      <div className="workspace-task-archive background-task-list">
        {visible.map(task => {
          const open = selected === task.id;
          const fromDetails = open ? current?.runs[0] : undefined;
          const last = fromDetails && (!task.last_run || fromDetails.id === task.last_run.id &&
            (fromDetails.state !== "运行中" || task.last_run.state === "运行中"))
            ? fromDetails : task.last_run;
          const waitingAuthorization = task.blocked && task.state === "启用";
          const state = waitingAuthorization ? "等待授权" : task.state;
          const repair = task.repair;
          const repairing = repair && ["待修复", "分析中"].includes(repair.state);
          const problem = task.error || (last && ["失败", "中断", "超时"].includes(last.state));
          const missedAt = time(task.last_missed);
          const disabled = !online || Boolean(pending);
          const change = task.state === "暂停" ? "resume" : "pause";
          return <article className="background-task" key={task.id} aria-label={task.name}>
            <h3>{task.name}</h3>
            <p className="utility-kicker" data-state={problem ? "failed" : undefined}>
              {state} · {plan(task)} · {deliveryLabel[task.delivery]}
            </p>
            <p className="utility-kicker">下次：{waitingAuthorization ? "等待授权" : time(task.due) || "暂无计划"}
              {" · "}上次：{last ? `${last.state} ${time(last.finished ?? last.started)}` : "未运行"}</p>
            {missedAt && <p className="utility-kicker">
              最近错过：{missedAt} · 超过补跑时限，未执行
            </p>}
            {task.error && <p role="status">{task.error}</p>}
            {!open && last?.diagnostic && <p className="background-run-diagnostic">{last.stage && stageLabel[last.stage] ? stageLabel[last.stage] + " · " : ""}{last.diagnostic}</p>}
            {repair && <div className="background-repair-status" role="status">
              <strong>自动修复：{repair.state}</strong>
              {repair.diagnostic && <p>{repair.diagnostic}</p>}
            </div>}
            {task.first_sample && <p className="utility-kicker">首次采样：{task.first_sample.state}
              {task.first_sample.reason && ` · ${task.first_sample.reason}`}</p>}
            {task.state !== "已停止" && <div className="workspace-task-actions">
              <Button variant="quiet" className="background-run-action" disabled={disabled || task.blocked || task.state !== "启用" || last?.state === "运行中" || Boolean(repairing)}
                onClick={() => void act(task, "run")}>{pending?.id === task.id && pending.mode === "run" ? "请求中…" : "立即运行"}</Button>
              <Button variant="quiet" disabled={disabled || task.blocked && change === "resume"}
                onClick={() => void act(task, change)}>{change === "pause" ? "暂停" : "恢复"}</Button>
              <Button variant="quiet" disabled={disabled || task.blocked || !canEdit || last?.state === "运行中"} onClick={() => onEdit(task)}>修改任务</Button>
            </div>}
            <Disclosure indicator={false} label={<><span aria-hidden="true">›</span>运行记录</>} open={open} onOpenChange={value => {
              setDetail(undefined); setReadError(""); setSelected(value ? task.id : "");
            }}>
              {open && readError && <p role="status">
                {current ? "暂时无法刷新，仍显示上次记录：" : "读取失败："}{readError}
                {online && <Button type="button" variant="quiet" onClick={() => { setReadError(""); setRequest(value => value + 1); }}>重试读取</Button>}
              </p>}
              {open && (!current ? !readError && <p role="status">{online ? "正在读取…" : "重新连接后可查看运行记录。"}</p> : <>
                <h4 className="background-record-title">最近运行</h4>
                {current.runs.length ? <ul className="background-run-list" aria-label="最近运行">{current.runs.map(run => {
                  const recordedAt = parsedTime(run.finished ?? run.started);
                  const failed = ["失败", "中断", "超时"].includes(run.state);
                  return <li key={run.id} className="background-run-record">
                    <div className="background-run-meta">
                      <strong data-state={failed ? "failed" : undefined}>{run.state}</strong>
                      {run.stage && stageLabel[run.stage] && <small>{stageLabel[run.stage]}{run.delivery_state && deliveryStateLabel[run.delivery_state] ? " · " + deliveryStateLabel[run.delivery_state] : ""}</small>}
                      {recordedAt && <time dateTime={recordedAt.toISOString()}>{displayTime.format(recordedAt)}</time>}
                    </div>
                    {run.diagnostic && <p className="background-run-diagnostic">{run.diagnostic}</p>}
                    <RunReport raw={run.result} />
                  </li>;
                })}</ul> : <p>还没有运行记录。</p>}
                {Boolean(current.repairs?.length) && <><h4 className="background-record-title">修复记录</h4>
                  <ul className="background-run-list" aria-label="修复记录">{current.repairs!.map(entry =>
                    <li key={entry.id} className="background-run-record"><div className="background-run-meta">
                      <strong>{entry.state}</strong><small>分析 {entry.attempts} 次{entry.applied_revision != null ? ` · 版本 ${entry.applied_revision}` : ""}</small>
                    </div>{entry.diagnostic && <p className="background-run-diagnostic">{entry.diagnostic}</p>}</li>)}</ul></>}
                {current.observations.length > 0 && <><h4>观察结果</h4><ul aria-label="观察记录">{current.observations.map(event =>
                  <li key={`${event.source}:${event.id}`}>
                    <div className="workspace-task-info"><strong>{observationLabel[event.disposition] ?? "观察结果"}</strong>
                      <small>{time(event.time)} · {facts(event)}</small></div>
                    {event.message !== null && <Button variant="quiet" onClick={() => onReply(event.message!)}>查看这次结果</Button>}
                  </li>)}</ul></>}
                {(task.source !== null || task.state !== "已停止") && <div className="background-record-actions">
                  {task.source !== null && <Button variant="quiet" className="background-rule-action" onClick={() => onReply(task.source!)}>查看规则</Button>}
                  {task.state !== "已停止" && <Button variant="quiet" className="background-stop-action" disabled={disabled || Boolean(readError)}
                    onClick={() => void act(task, "stop")}>停止计划</Button>}
                </div>}
              </>)}
            </Disclosure>
          </article>;
        })}
      </div>
    </div>
  </section>;
}
