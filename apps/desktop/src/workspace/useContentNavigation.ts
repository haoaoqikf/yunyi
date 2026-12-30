import type { useWorkspaceLayout } from "./WorkspaceGrid";
import type { ContentTarget, ResourceReference } from "../contracts/resource";
import type { ChatMessage } from "../contracts/conversation";
import type { Panel } from "../contracts/panel";
import { isLayoutEdit, type LayoutEdit, type Placement, type TargetRequest } from "../contentNavigation";
import { useRef, useState } from "react";
import { call, errorText } from "../client";
import { tableIntent } from "../workspaceIntent";
import type { MessageComposer } from "../composer/useMessageComposer";
import type { WorkspaceState } from "./useWorkspaceState";
import type { WorkspaceNavigation } from "./useWorkspaceNavigation";
import type { ConversationReading } from "../conversation/useConversationReading";

type ContentOption = { target: ContentTarget; label: string; source: number };
type ContentResponse = { target?: ContentTarget; placement?: Placement; choices?: ContentOption[]; notice?: string };

export function useContentNavigation(
  workspace: WorkspaceState, navigation: WorkspaceNavigation, draft: MessageComposer,
  layout: ReturnType<typeof useWorkspaceLayout>, canKeepBase: boolean,
) {
  const {
    session: { data, anchor, online }, analysis: { rootWorkspace, selectedWorkspace },
    contentHost, utility, setShowUtilityResource, analysisView, setAnalysisView, setPausedScene,
    focusedPreview, setStandby, setTranscript, decisionPending,
  } = workspace;
  const { openUtility, leaveUtilityForResult } = navigation;
  const { setVisiblePane } = layout;
  const {
    composer: { input, setInput }, attachments: { composerRevision }, setNotice, setInFlight, setPresentationWait,
  } = draft;
  const { invalidatePresentation, isPresentationCurrent } = contentHost;
  const [contentChoices, setContentChoices] = useState<{
    text: string; kind: string; placement: Placement; items: ContentOption[];
  } | null>(null);
  const switchOrigin = useRef<{analysis:boolean; preview:boolean; utility:typeof utility} | undefined>(undefined);
  const [tableMonths, setTableMonths] = useState<ReadonlyMap<string, number>>(new Map());

  // A newer navigation cancels presentation. Editing the draft only cancels text restoration.
  function requestContent<T>(text: string | undefined, request: () => Promise<T>, present: (result: T) => void, label?: string) {
    const ticket = invalidatePresentation();
    const revision = ++composerRevision.current;
    if (text !== undefined) setInput("");
    setNotice("");
    setInFlight(count => count + 1);
    if (label) setPresentationWait({ ticket, label });
    void request().then(result => {
      if (isPresentationCurrent(ticket)) present(result);
    }).catch(error => {
      if (!isPresentationCurrent(ticket)) return;
      if (text && composerRevision.current === revision) setInput(value => value || text);
      setNotice(errorText(error));
    }).finally(() => {
      setInFlight(count => count - 1);
      if (label) setPresentationWait(current => current?.ticket === ticket ? undefined : current);
    });
  }

  function openTablePanel(id: number, block: number, text?: string) {
    if (utility) leaveUtilityForResult();
    requestContent(text || undefined, () => call<{ part: Panel }>("panel.open_table", { id, block, ...(text ? { text } : {}) }), ({ part }) => {
      setStandby(false);
      if (text) setTranscript(false);
      contentHost.panelPreview.show(part, id, block);
    });
  }

  function filterTable(table: NonNullable<ConversationReading["activeTable"]>, months: number, clearFollow: () => void) {
    const { key, resource } = table;
    const text = input.trim();
    requestContent(text, () => call("workspace.open_content", {
      kind: "table", target: { kind: "resource", id: resource.id, version: resource.version }, text,
    }), () => {
      setTableMonths(previous => new Map(previous).set(key, months));
      clearFollow();
    });
  }

  function openTable(command: NonNullable<ReturnType<typeof tableIntent>>) {
    const isTable = (ref: ResourceReference) => ref.kind === "document" && /\.(?:csv|xlsx)$/i.test(ref.name);
    const current = contentHost.session?.view;
    const active = current?.kind === "resource" && isTable(current.resource) ? current.resource : undefined;
    const selected = anchor === null ? undefined : data.messages.find(message => message.id === anchor);
    const inAnalysis = rootWorkspace?.kind === "structured"
      ? [...(rootWorkspace.snapshot.evidence ?? []), ...rootWorkspace.snapshot.rows.flatMap(row => row.evidence)]
          .flatMap(item => item.resource ? [item.resource] : []).filter(isTable) : [];
    const refs = (mt?: ChatMessage) => mt?.resources?.filter(isTable) ?? [];
    const available = data.messages.flatMap(m => refs(m));
    const currentAnswer = selected?.role === "云仪" ? selected
      : [...data.messages].reverse().find(message => message.role === "云仪");
    const currentRefs = [...refs(currentAnswer), ...refs(selected),
      ...refs(data.messages.find(message => message.id === currentAnswer?.reply_to))];
    const containsTable = (node: Panel["layout"]): boolean => node.type === "table"
      || ("children" in node && node.children.some(containsTable));
    const panelTables = (currentAnswer?.detail.components ?? []).flatMap((part, block) =>
      containsTable(part.layout) ? [block] : []);
    if (!command.name && !active && !inAnalysis.length && !currentRefs.length && currentAnswer && panelTables.length) {
      if (panelTables.length === 1) openTablePanel(currentAnswer.id, panelTables[0], input.trim());
      else setNotice("当前结果有多个表格，请点选要打开的那一个。");
      return;
    }
    const group = command.name
      ? available.filter(ref => ref.name.toLocaleLowerCase() === command.name.toLocaleLowerCase())
      : active ? [active] : inAnalysis.length ? inAnalysis
        : currentRefs;
    const matches = [...new Map(group.map(ref => [ref.id + "/" + ref.version, ref])).values()];
    if (matches.length !== 1) {
      setNotice(matches.length ? "有多份表格符合，请从结果或对话记录点选一份。"
        : "没有找到已登记的表格。可以先选择文件，或从对话记录打开已有表格。");
      return;
    }
    const [target] = matches;
    openContentRequest(input.trim(), "table", "temporary", {kind:"resource",id:target.id,version:target.version});
  }
  function placeContent(target:ContentTarget, placement:Placement, automatic = false) {
    // Result-in-place, temporary reading, and explicit task switches share the
    // same host. The actual renderer depends on target, never on placement.
    if (utility && placement !== "switch") setShowUtilityResource(true);
    if (placement === "switch") {
      if (!switchOrigin.current) {
        switchOrigin.current = {analysis:analysisView,preview:Boolean(contentHost.session),utility};
        if (contentHost.session) contentHost.pausePreview();
      }
      if (utility) leaveUtilityForResult();
      if (analysisView) {
        setAnalysisView(false);
        setPausedScene(selectedWorkspace ? "work" : null);
      }
    }
    if (!automatic || !focusedPreview) setVisiblePane(automatic ? "content" : "preview");
    contentHost.openContent(target,placement,automatic,placement === "temporary");
  }

  function openContentRequest(text: string, kind: string, placement: Placement, target?: TargetRequest, assist = false) {
    setContentChoices(null);
    const label = kind === "web" ? "正在打开网页" : kind === "table" ? "正在打开表格" : "正在打开原文";
    requestContent(text, () => call<ContentResponse>("workspace.open_content", {
      text, kind, placement, target, assist,
    }), result => {
      if (result.target) {
        setStandby(false);
        setTranscript(false);
        placeContent(result.target,placement === "temporary" ? result.placement ?? placement : placement);
      } else {
        setContentChoices(result.choices?.length ? {text,kind,placement,items:result.choices} : null);
        setNotice(result.notice || "找到多个可能目标，选一个在云仪里打开。");
      }
    }, label);
  }

  function chooseContent({ target, source }: ContentOption) {
    if (!contentChoices || decisionPending || !online) return;
    openContentRequest(contentChoices.text, contentChoices.kind, contentChoices.placement, target.kind === "web"
      ? { kind: "web", url: target.url, source }
      : { kind: "resource", id: target.resource.id, version: target.resource.version });
  }

  function planLayout() {
    const text = input.trim();
    requestContent(text, () => call<{ edit: unknown }>("workspace.plan_layout", {
      text, placement: contentHost.layout.placement,
    }), ({ edit }) => {
      if (isLayoutEdit(edit)) changeContentLayout(edit);
      else setNotice("还不能确定要怎么排，可以说「并排」「移到下面」或「网页宽一点」。");
    }, "正在调整布局");
  }

  function dismissContent() {
    const origin = switchOrigin.current;
    if (origin) {
      switchOrigin.current = undefined;
      contentHost.closeVisible?.();
      if (origin.preview) contentHost.resumePreview();
      if (origin.analysis) setAnalysisView(true);
      if (origin.utility) {
        openUtility(origin.utility);
        if (origin.preview) setShowUtilityResource(true);
      }
      setPausedScene(null);
    } else contentHost.closeVisible?.();
  }
  function changeContentLayout(edit:LayoutEdit) {
    if (!focusedPreview) return;
    if ((edit !== "temporary" && edit !== "undo") && !canKeepBase) {
      setNotice("目前只有一份内容。打开工作台后可以对照排列。");
      return;
    }
    setVisiblePane("preview");
    contentHost.changeLayout(edit);
  }

  return {
    contentChoices, setContentChoices, chooseContent, openContentRequest, placeContent, dismissContent,
    changeContentLayout, planLayout, openTablePanel, openTable, filterTable, tableMonths,
  };
}

export type ContentNavigation = ReturnType<typeof useContentNavigation>;
