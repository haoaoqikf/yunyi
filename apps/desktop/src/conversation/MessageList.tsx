import type { ResourceReference } from "../contracts/resource";
import type { ChatMessage, Surface } from "../contracts/conversation";
import { type PeriodView } from "../panel/sharedPeriod";
import { presentableReply } from "../CommandStatus";
import { WebLink } from "../webLink";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { call, errorText } from "../client";
import { MessageCopy } from "../ClipboardActions";
import { SurfaceSlot } from "../SurfaceHost";
import type { useReplySelection } from "./useReplySelection";
import { BrandMark } from "../design-system/icons/BrandMark";
import { MessageContent } from "../StreamingReply";
import { MessageResources } from "../Resources";
import { QuestionPreview, useHistoryQuestionBodies } from "../historyQuestionBodies";
import { Button } from "../design-system/components/Button";
import { WorkDirectory } from "../workspace/WorkDirectory";
import type { useConversationSession } from "./useConversationSession";

const clock = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function localTime(utc: string) {
  const date = new Date(utc.includes("T") ? utc : utc.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? utc : clock.format(date);
}
const firstSampleLabels: Record<string, string> = {
  待采样: "等待首次采样",
  运行中: "正在首次采样",
  完成: "首次采样成功",
  失败: "首次采样失败",
  超时: "首次采样超时",
  未执行: "首次采样未执行",
  已停止: "首次采样已停止",
  中断: "首次采样中断",
};

export function MessageList({
  session, selection, transcript, visible, followOutput, periodViews,
  setReplyPeriod, onOpen, openTablePanel, revealAnalysis, retryFeedback, openBackground, setNotice,
}: {
  session: ReturnType<typeof useConversationSession>;
  selection: Pick<ReturnType<typeof useReplySelection>, "reading" | "candidate" | "byMessage" | "hasLiveFrame">;
  transcript: boolean;
  visible: boolean;
  followOutput: () => void;
  periodViews: ReadonlyMap<number, PeriodView>;
  setReplyPeriod: (id: number, view: PeriodView) => void;
  onOpen: (resource: ResourceReference) => void;
  openTablePanel: (id: number, block: number) => void;
  revealAnalysis: (kind: "analysis" | "structured", id: number) => void;
  retryFeedback: (message: ChatMessage) => ReactNode;
  openBackground: (task: string) => void;
  setNotice: (text: string) => void;
}) {
  const {
    data, online, refresh, stream, page, loadEarlier, loadingEarlier, anchor, run,
    busy, pendingSurfaceAction, act, openModal, surfaceError,
  } = session;
  const { reading, candidate, byMessage, hasLiveFrame } = selection;
  const questionBodies = useMemo(() => new Map(data.messages.map(m => [m.id, m.body])), [data.messages]);
  const historicalQuestions = useHistoryQuestionBodies();
  const [flowRetries, setFlowRetries] = useState<ReadonlySet<number>>(new Set());
  async function retryFlowchart(id: number) {
    if (!online || flowRetries.has(id)) return;
    setFlowRetries(current => new Set(current).add(id));
    setNotice("");
    try {
      await call("chat.retry_flowchart", { id });
      await refresh();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setFlowRetries(current => new Set([...current].filter(active => active !== id)));
    }
  }
  function slot(surface: Surface) {
    return <SurfaceSlot key={surface.id} surface={surface} busy={busy}
      pendingAction={pendingSurfaceAction?.id === surface.id ? pendingSurfaceAction.action : undefined}
      act={(action, extra) => act(surface, action, extra)} onOpen={() => openModal(surface)}
      error={surfaceError?.id === surface.id ? surfaceError.text : undefined} />;
  }
  function messageSurfaces(message: number) {
    const attached = byMessage.get(message) ?? [];
    return attached.map(surface => surface.kind === "run" ? null : slot(surface));
  }

  return <>
    {transcript && data.older && (
      <Button variant="bare" disabled={loadingEarlier} onClick={loadEarlier}>
        更早的记录
      </Button>
    )}
    {transcript && data.newer && (
      <Button variant="bare" onClick={() => page(null)}>返回最新记录</Button>
    )}
    {reading.map((original) => {
      const full = original.body_preview ? historicalQuestions.bodies.get(original.id) : undefined;
      const m = full?.body === undefined ? original : { ...original, body: full.body, body_preview: undefined };
      const userMessage = m.role === "用户";
      const actions = messageSurfaces(m.id);
      const controlsOnly = userMessage && !transcript;
      const hasActions = actions.some(Boolean);
      if (controlsOnly && !hasActions && m.status !== "失败") return null;
      if (!transcript && m.role === "云仪" && m.status === "生成中" && !presentableReply(m)
          && !(m.reply_to === candidate?.id && hasLiveFrame)) return null;
      const copyable = (userMessage || m.role === "云仪") && m.status !== "生成中" && !m.body_preview && m.body.trim();
      const messageMeta = <div className="meta">
        {!userMessage && <BrandMark />}
        {!userMessage && <b>{m.role}</b>}
        {m.detail.classroom && <small>课堂演练</small>}
        {m.item && <span>{m.item}</span>}
        <time dateTime={m.created} tabIndex={userMessage ? 0 : undefined}>{localTime(m.created)}</time>
        {(m.status === "回答中断" || m.status === "已停止") && <small>{m.status}</small>}
      </div>;
      return <article
        key={
          m.role === "云仪" && m.reply_to ? "reply-" + m.reply_to : m.id
        }
        id={m.id < 0 ? "reply-in-progress-" + m.reply_to : "msg-" + m.id}
        data-author={controlsOnly ? undefined : userMessage ? "user" : "assistant"}
        data-result={transcript ? undefined : controlsOnly ? "action" : "answer"}
        data-status={m.status}
        className={anchor === m.id ? "highlight" : ""}
      >
        {transcript && !userMessage && messageMeta}
        {!transcript && (m.status === "回答中断" || m.status === "已停止") &&
          <p className="reply-terminal" role="status">{m.status}</p>}
        {!controlsOnly && (m.body_preview ? <QuestionPreview
          text={m.body} id={m.id} state={full} load={historicalQuestions.load}
        /> : <MessageContent
          message={m}
          stream={stream}
          onGrow={followOutput}
          visible={visible}
          mainWorkspace={!transcript}
          questionText={m.reply_to == null ? undefined : questionBodies.get(m.reply_to) ?? (candidate?.id === m.reply_to ? candidate.body : undefined)}
          periodView={periodViews.get(m.id)}
          onPeriod={m.detail.components?.some(part => part.period_binding) ? view => setReplyPeriod(m.id, view) : undefined}
          resources={m.resources}
          onOpen={onOpen}
        />)}
        {!controlsOnly && m.role !== "云仪" && <MessageResources
          resources={m.resources}
          body={m.body}
          onOpen={onOpen}
        />}
        {transcript && m.detail.content_url && <p><WebLink href={m.detail.content_url}>重新打开网页</WebLink></p>}
        {transcript && m.detail.table_panel && <Button variant="quiet"
          onClick={() => openTablePanel(m.detail.table_panel!.id, m.detail.table_panel!.block)}>
          打开表格：{m.detail.table_panel.title}
        </Button>}
        {m.detail.retry_flowchart && <Button variant="quiet" disabled={!online || flowRetries.has(m.id)}
          onClick={() => void retryFlowchart(m.id)}>{flowRetries.has(m.id) ? "正在重试流程图…" : "重试流程图"}</Button>}
        {m.detail.structured && <Button variant="quiet" onClick={() => revealAnalysis("structured", m.detail.structured!)}>打开结构化分析</Button>}
        {m.detail.workbench && <Button variant="quiet" data-preview-trigger={`workbench-${m.detail.workbench}`}
          onClick={() => revealAnalysis("analysis", m.detail.workbench!)}>打开数据工作台</Button>}
        {m.status === "失败" && <p>{retryFeedback(m)}</p>}
        {m.detail.source && <p>来源：{m.detail.source}</p>}
        {m.detail.observation && m.detail.background_task && <Button variant="quiet"
          onClick={() => openBackground(m.detail.background_task!)}>
          查看监控任务
        </Button>}
        {(data.background ?? []).filter((task) => task.source === m.id).map((task) => (
          <div className="feedback" key={task.id}>
            <p>{task.name} · {task.blocked ? "等待授权" : task.error ?? task.state}
              {task.due && ` · 下次 ${new Date(task.due).toLocaleString()}`}
            </p>
            {task.first_sample && <p role="status">
              {firstSampleLabels[task.first_sample.state] ?? "首次采样待核实"}
              {task.first_sample.reason && `：${task.first_sample.reason}`}
            </p>}
            <Button variant="bare" onClick={() => openBackground(task.id)}>管理后台任务</Button>
          </div>
        ))}
        {!userMessage && Boolean(copyable) && <MessageCopy author="assistant" />}
        {actions}
        {userMessage && transcript && <div className="user-message-footer">
          {messageMeta}
          {Boolean(copyable) && <MessageCopy author="user" />}
        </div>}
      </article>;
    })}
    {data.tasks.map((t) => (
      <WorkDirectory key={t.id} task={t} run={run} />
    ))}
    {(byMessage.get(null) ?? []).map((surface) => (
      <SurfaceSlot key={surface.id} surface={surface} busy={busy}
        pendingAction={pendingSurfaceAction?.id === surface.id ? pendingSurfaceAction.action : undefined}
        act={(action, extra) => act(surface, action, extra)}
        onOpen={() => openModal(surface)} />
    ))}
  </>;
}
