import { useWorkspaceLayout, WorkspaceGrid } from "./workspace/WorkspaceGrid";
import type { ChatMessage } from "./contracts/conversation";
import { CommandStatus, presentableReply } from "./CommandStatus";
import { Discovery, DiscoveryDetail, DiscoveryEmpty } from "./Discovery";
import { DiscoveryNotice } from "./DiscoveryNotice";
import { useDiscoveryNotice } from "./useDiscoveryNotice";
import { WorkspaceReveal } from "./design-system/SurfaceMotion";
import { useThreadResize } from "./threadResize";
import { useFloatingEntry } from "./floatingEntry";
import { WebLinkContext } from "./webLink";
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { browserClient, logoutBrowser, mobileClient } from "./clientHost";
import { isTauri } from "@tauri-apps/api/core";
import { call, errorText } from "./client";
import { workspaceTaskKey } from "./workspaceTask";
import { CopyContextMenu } from "./ClipboardActions";
import { MobileSetup } from "./MobileSetup";
import { ModalHost } from "./ModalHost";
import { PanelFocusContext } from "./panel/focus";
import { syncNativeTitlebar } from "./appearance";
import { BrandMark } from "./design-system/icons/BrandMark";
import { MessageContent } from "./StreamingReply";
import { ActiveResourcePreview } from "./Resources";
import { PanelExpandContext } from "./panel/expand";
import { WorkspaceObjective, WorkspaceRoot } from "./WorkspaceRoot";
import { WorkspaceHistory } from "./WorkspaceHistory";
import { WorkspaceExecution } from "./WorkspaceExecution";
import { WorkspaceTasks } from "./WorkspaceTasks";
import { WorkspaceBackground } from "./WorkspaceBackground";
import { WorkspaceSurfaces } from "./WorkspaceSurfaces";
import { WorkspaceLayout, WorkspaceProgressSummary } from "./workspace/WorkspaceLayout";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { ComposerForm } from "./composer/ComposerForm";
import { ParallelNotice } from "./conversation/ParallelNotice";
import { MessageList } from "./conversation/MessageList";
import { useSettings } from "./settings/useSettings";
import { PendingDecisions } from "./conversation/PendingDecisions";
import { useMessageComposer } from "./composer/useMessageComposer";
import { useWorkspaceState } from "./workspace/useWorkspaceState";
import { useWorkspaceNavigation } from "./workspace/useWorkspaceNavigation";
import { useConversationReading } from "./conversation/useConversationReading";
import { useContentNavigation } from "./workspace/useContentNavigation";
import { useMessageSubmission } from "./composer/useMessageSubmission";

const Preferences = lazy(() => import("./Preferences"));

const ignoreGrowth = () => {};

export default function App() {
  const titlebarPalette = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (titlebarPalette.current) return syncNativeTitlebar(titlebarPalette.current);
  }, []);
  const conversationEntry = useRef<HTMLDivElement>(null);
  const draft = useMessageComposer();
  const {
    composer, attachments, editor, focus, setFocus, panelFocus, clearPanelFocus, panelFocusPublisher,
    periodViews, setReplyPeriod, notice, setNotice, sendingQuestion,
  } = draft;
  const { input, setInput } = composer;
  const { drafts, missingDrafts, filesReading, composerRevision } = attachments;
  const workspace = useWorkspaceState(draft);
  const {
    thread, layoutRoot, mainContent, followTail, followOutput, panel, settingsOpened, session, analysis, contentHost,
    startupResolved, startupDecision, setStartupAttention, decisionPending, standby, utility,
    transcript, focusedPreview, pausedScene, workspacePending, showWorkspaceProgress, executionRevision, restoredExecution,
  } = workspace;
  const {
    data, stream, loaded, connection, online, connect, refresh, run, retry, pendingRetries, modals, busy,
    pendingSurfaceAction, surfaceError, act, openModal, closeModal,
  } = session;
  const {
    workspaceTask, taskStructured, taskWorkbench, selectedWorkspace, rootWorkspace,
    rawVisible, evidenceRow, arrangements, arrangeResults,
    inspectRaw, inspectEvidence, openEvidenceResource, structuredAction, updateWorkbench, workspaceProgress,
  } = analysis;
  const preferences = useSettings(panel === "设置", online);
  const navigation = useWorkspaceNavigation(workspace);
  const {
    settingsEntry, openSettings, backToChat, discoveryEntry, showDiscoveries, openWebLink, openUtility, closeUtility,
    jumpFromUtility, openUtilityResource, openBackground, openHistory, openExecution, showTranscript, locate,
    showDelegation, inspectDiscovery, clearAnalysis, returnToComposer, resumeFromHistory, revealAnalysis, exitAnalysisView, resumeScene,
  } = navigation;
  const replies = useConversationReading(workspace, draft);
  const {
    selection, activeTable, sharedReady, showLatestAnswer, showFollowQuestion, followAnswer, localAnalysisReply,
    tableQuestion, tableAnswer,
  } = replies;
  const {
    messages, reading, hasLiveResult, foregroundWaiting, activeCommand, activeStep, commandCount, backgroundHandoff,
  } = selection;
  const discoveryItems = data.discovery?.items ?? [];
  const discoveryEligible = loaded && online && !decisionPending && !data.newer && !transcript && discoveryItems.length > 0;
  const welcome = !focusedPreview && !utility && !rootWorkspace && !startupDecision && loaded && online
    && !transcript && (standby || (messages.length === 0 && !data.older && !data.newer))
    && !(data.streams?.length) && !sendingQuestion && !data.tasks.length && !decisionPending;

  const nativeCaption = isTauri() && !mobileClient();
  const canKeepBase = Boolean(utility || rootWorkspace || workspacePending || messages.some(message=>message.role==="云仪"));
  const layout = useWorkspaceLayout({
    base: utility ? "utility" : welcome ? "standby" : (rootWorkspace || workspacePending) && !transcript ? "workspace" : "reading",
    hasContent:canKeepBase, preview:focusedPreview, placement:contentHost.layout.placement,
  });
  const { baseVisible, previewVisible, expanded } = layout.scene;
  const content = useContentNavigation(workspace, navigation, draft, layout, canKeepBase);
  const {
    changeContentLayout, dismissContent, tableMonths, openTablePanel, contentChoices, chooseContent, setContentChoices,
  } = content;
  const { submit, stopReply, chooseSuggestion, parallel, offlineBlocked, local, sending } =
    useMessageSubmission(workspace, navigation, draft, replies, content, layout);

  const threadVisible = panel === "对话" && layout.scene.readingVisible;
  const arrangement = workspaceTask ? arrangements.get(workspaceTaskKey(workspaceTask)) : undefined;
  const canArrange = rootWorkspace?.kind === "analysis" || Boolean(rootWorkspace?.kind === "structured"
    && rootWorkspace.snapshot.visual && rootWorkspace.snapshot.rows.length);
  const displayArrangement = rootWorkspace?.kind === "analysis"
    ? (rawVisible ? arrangement ?? "compare" : "flow") : arrangement;
  const activePanel = contentHost.panelPreview.open;
  const panelInThread = Boolean(activePanel && reading.some(message => message.id === activePanel.messageId
    && message.detail.components?.[activePanel.block ?? 0]?.title === activePanel.part.title));
  const reviewingDiscovery = utility?.kind === "discoveries" || utility?.kind === "discovery";
  const discoveryAvailable = discoveryEligible && !reviewingDiscovery;
  const discoveryNotice = useDiscoveryNotice(discoveryItems,
    discoveryAvailable && panel === "对话" && !(nativeCaption && focusedPreview && contentHost.session?.view.kind === "web"),
    Boolean(reviewingDiscovery && online && !decisionPending));
  // The card and the toolbar entry are two states of the same inbox.
  const showingDiscoveryNotice = discoveryNotice.items.length > 0;
  const discoveryAsAction = discoveryAvailable && !showingDiscoveryNotice;
  const onThreadScroll = useThreadResize(thread, followTail, threadVisible);
  // Keep WebView2 and the detachable preview out of the floating layer.
  const floatingEntry = threadVisible && !welcome && !focusedPreview && !utility && !rootWorkspace;
  useFloatingEntry(floatingEntry, thread, conversationEntry, followTail);

  function retryFeedback(question: ChatMessage, inPlace = false) {
    const pending = pendingRetries.has(question.id);
    return <>
      <span role="status">{pending ? "正在重试…" : question.detail.error
        || (inPlace ? "这条追问没有完成。" : "这条回答没有完成。")}</span>{" "}
      <Button variant={inPlace ? "quiet" : "bare"} type="button" disabled={!online || busy || pending}
        aria-label={inPlace ? "重试当前追问" : undefined} onClick={() => void retry(question.id, inPlace)}>重试</Button>
    </>;
  }
  function failedFollowUp(question: ChatMessage) {
    return <div className="workspace-retry">{retryFeedback(question, true)}</div>;
  }

  return (
    <WebLinkContext.Provider value={openWebLink}>
    <WorkspaceLayout
      className="layout"
      root={layoutRoot} thread={thread} editor={editor} followTail={followTail}
      expanded={panel === "对话" && expanded}
      showProgress={threadVisible && showWorkspaceProgress}
      dialogOpen={online && modals.length > 0}
      data-connection={connection}
    >
      <CopyContextMenu />
      <header className="toolbar" data-native-caption={nativeCaption || undefined}>
        <span className="native-caption-palette" ref={titlebarPalette} hidden />
        {!nativeCaption && <div className="brand"><BrandMark />云仪</div>}
        {!focusedPreview && !utility && !transcript && rootWorkspace && panel === "对话" && <WorkspaceObjective key={rootWorkspace.snapshot.id} workspace={rootWorkspace} />}
        {panel === "对话" ? <div className="toolbar-actions">
          {focusedPreview ? null : utility ? <Button variant="quiet" className="workspace-root-exit" onClick={closeUtility}>
            <Icon name="back" size="toolbar" />{utility.kind === "discoveries" || utility.kind === "discovery" ? "返回" : "返回对话"}
          </Button> : transcript ? <Button variant="quiet" className="workspace-root-exit" onClick={() => showTranscript(false)}>
            <Icon name="back" size="toolbar" />返回现场
          </Button> : rootWorkspace
            ? <Button variant="quiet" className="workspace-root-exit" onClick={exitAnalysisView}>返回对话</Button>
            : pausedScene && !decisionPending && <Button variant="quiet" className="workspace-root-exit" onClick={resumeScene}>
              {pausedScene === "work" ? "继续工作" : "继续查看"}
            </Button>}
          {discoveryAsAction && <Button variant="quiet" className="workspace-root-exit" data-discovery-entry ref={discoveryEntry}
            onClick={showDiscoveries}>发现 {discoveryItems.length}</Button>}
          {!transcript && !focusedPreview && !utility && canArrange && !decisionPending &&
            <Button variant="quiet" className="workspace-root-exit" onClick={() => arrangeResults(displayArrangement === "compare" ? "flow" : "compare")}>
              {displayArrangement === "compare" ? "上下阅读" : "并排对照"}
            </Button>}
          {sharedReady && <Button variant="quiet" className="workspace-root-exit"
            onClick={showLatestAnswer}>最新回答</Button>}
          {import.meta.env.MODE !== "android" && nativeCaption && online && <MobileSetup/>}
          {mobileClient() && !utility && !focusedPreview && !transcript && <Button variant="quiet" className="workspace-root-exit" onClick={()=>openHistory("", true)}>历史</Button>}
          {nativeCaption && online && <Button variant="quiet" className="workspace-root-exit"
            onClick={() => void call("web.open_local").catch(error => setNotice(errorText(error)))}>网页端</Button>}
          {browserClient() && <Button variant="quiet" className="workspace-root-exit"
            onClick={() => void logoutBrowser().catch(error => setNotice(errorText(error)))}>退出网页</Button>}
          <Button variant="quiet" className="toolbar-icon" ref={settingsEntry} onClick={openSettings} aria-label="设置" title="设置">
            <Icon name="settings" size="toolbar" />
          </Button>
        </div> : <Button variant="quiet" className="toolbar-back" onClick={backToChat}>
          <Icon name="back" size="toolbar" />返回对话
        </Button>}
      </header>
      <main id="chat-pane" className="chat-view" data-welcome={welcome || undefined}
        data-floating-entry={floatingEntry || undefined}
        data-workspace-layout={!utility && !focusedPreview && !transcript ? rootWorkspace?.kind : undefined}
        aria-label={expanded ? "工作空间" : "对话"} hidden={panel !== "对话"}>
        {showingDiscoveryNotice && <DiscoveryNotice items={discoveryNotice.items} count={discoveryItems.length}
          onClose={discoveryNotice.close} onOpen={showDiscoveries} />}
        <WorkspaceGrid layout={layout} contentHost={contentHost}>
        <WorkspaceSurfaces host={contentHost} visible={panel === "对话" && previewVisible}
          canArrange={canKeepBase && previewVisible} onLayout={changeContentLayout} onDismiss={dismissContent}
          tableMonths={tableMonths}
          response={tableQuestion && (presentableReply(tableAnswer) || hasLiveResult || tableQuestion.status === "失败") && <section className="table-reading-answer" aria-label="表格分析">
            <h2>表格分析</h2>
            {tableAnswer ? <MessageContent message={tableAnswer} stream={stream} onGrow={ignoreGrowth}
              visible={focusedPreview} resources={tableAnswer.resources} onOpen={contentHost.openResource}
              /> : null}
            {tableQuestion.status === "失败" && failedFollowUp(tableQuestion)}
          </section>}
          enabled={panel === "对话" && focusedPreview && !modals.length} panelInThread={panelInThread} />
        <div ref={mainContent} className="scene-base" hidden={!baseVisible}>
        <PanelFocusContext.Provider value={panelFocusPublisher}>
          <PanelExpandContext.Provider value={contentHost.panelPreview}>
          <ActiveResourcePreview.Provider value={contentHost.resourcePreview}>
        {!focusedPreview && !utility && !transcript && workspacePending &&
          <section className="workspace-root-view" aria-label="准备数据分析">
            <p className="workspace-loading" role="status">正在打开数据分析…</p>
          </section>}
        {selectedWorkspace && (rootWorkspace || pausedScene === "work") && <WorkspaceReveal key={selectedWorkspace.snapshot.id} animateIn={startupResolved}
          visible={baseVisible && !utility && !transcript && Boolean(rootWorkspace)}>
          {rootWorkspace && showWorkspaceProgress && <WorkspaceProgressSummary progress={workspaceProgress} />}
          <WorkspaceRoot workspace={selectedWorkspace} update={updateWorkbench}
          rawVisible={rawVisible} onInspectRows={inspectRaw}
          inspectEvidence={inspectEvidence} evidenceRow={evidenceRow} openEvidence={openEvidenceResource} structuredAction={structuredAction}
          arrangement={arrangement}
          response={showFollowQuestion && !localAnalysisReply && (presentableReply(followAnswer) || hasLiveResult || showFollowQuestion.status === "失败") && <section className="workspace-follow-answer" aria-label="当前追问">
            {followAnswer ? <MessageContent message={followAnswer} stream={stream} onGrow={ignoreGrowth}
              visible={!transcript && !focusedPreview && !utility && panel === "对话"} resources={followAnswer.resources}
              onOpen={contentHost.openResource} /> : null}
            {showFollowQuestion.status === "失败" && failedFollowUp(showFollowQuestion)}
          </section>} /></WorkspaceReveal>}
          <section
            className="thread" data-transcript={transcript || undefined} hidden={!threadVisible}
            aria-label={transcript ? "连续对话" : "当前回答"}
            tabIndex={transcript ? -1 : undefined}
            ref={thread}
            onScroll={onThreadScroll}
          >
          <WorkspaceProgressSummary progress={showWorkspaceProgress ? workspaceProgress : []} />
          <MessageList session={session} selection={selection} transcript={transcript}
            visible={panel === "对话"} followOutput={followOutput}
            periodViews={periodViews} setReplyPeriod={setReplyPeriod} onOpen={contentHost.openResource}
            openTablePanel={openTablePanel} revealAnalysis={revealAnalysis} retryFeedback={retryFeedback}
            openBackground={openBackground}
            setNotice={setNotice} />
          </section>
        {utility && <WorkspaceReveal key={`utility-${utility.kind}`} visible={baseVisible}>
        {utility.kind === "discoveries" && <section className="workspace-utility" aria-label="发现列表">
          <div className="utility-reading">
            {discoveryItems.length === 0 ? <DiscoveryEmpty />
            : <Discovery items={discoveryItems} draftBlocked={Boolean(input || drafts.length || missingDrafts.length || focus || panelFocus)} busy={busy || filesReading || decisionPending || !online}
              onDismiss={id => void run(() => call("discovery.dismiss", id === undefined ? {all:true} : {id}))}
              onInspect={inspectDiscovery}
              onChoose={chooseSuggestion} />}
          </div>
        </section>}
        {utility.kind === "discovery" && <DiscoveryDetail
          item={data.discovery?.items.find(item => item.id === utility.item)}
          draftBlocked={Boolean(input || drafts.length || missingDrafts.length || focus || panelFocus)} busy={busy || filesReading || decisionPending || !online}
          onSource={openWebLink}
          onChoose={chooseSuggestion} />}
        {utility.kind === "background" && <WorkspaceBackground key={utility.visit}
          initial={utility.task} online={online} tasks={data.background ?? []}
          canEdit={!input && !drafts.length && !focus && !panelFocus}
          onEdit={task => {
            if (input || drafts.length || focus || panelFocus || !online) return;
            composerRevision.current++;
            setInput(`修改后台任务「${task.name}」（任务编号：${task.id}）：`);
            returnToComposer();
          }}
          onReply={jumpFromUtility} onReconnect={() => void connect(true)} onRefresh={refresh} />}
        {utility.kind === "execution" && <WorkspaceExecution key={utility.question} question={utility.question}
          online={online} visible={!focusedPreview} revision={executionRevision} stream={stream}
          initial={restoredExecution?.root === utility.question ? restoredExecution : undefined}
          onOpen={openUtilityResource}
          onLocate={jumpFromUtility} onStop={stopReply} />}
        {utility?.kind === "tasks" && <WorkspaceTasks online={online} delegations={data.tasks}
          onReconnect={() => void connect(true)}
          onDelegation={showDelegation} onReply={jumpFromUtility} onExecution={openExecution}
          onAnalysis={id => resumeFromHistory(id, "analysis")} />}
        {utility?.kind === "history" && <WorkspaceHistory key={utility.visit}
          initial={utility.query} direct={utility.direct} presentation={utility.presentation} onTranscript={showTranscript}
          onJump={jumpFromUtility}
          onResume={resumeFromHistory} onResource={openUtilityResource} />}
        </WorkspaceReveal>}
          </ActiveResourcePreview.Provider>
          </PanelExpandContext.Provider>
        </PanelFocusContext.Provider>
        </div>
        </WorkspaceGrid>
        {welcome && <div className="welcome-copy">
          <span className="welcome-mark"><BrandMark /></span>
          <h1>今天想做什么？</h1>
          <p>从一个问题开始，也可以交给云仪一件要跟进的事。</p>
        </div>}
        <div className="conversation-entry" ref={conversationEntry}>
        {contentChoices && <section className="chat-notice" aria-label="选择要打开的内容">
          {contentChoices.items.map((option, index) => <Button key={index} variant="quiet"
            onClick={() => chooseContent(option)}>{option.label}</Button>)}
        </section>}
        <ParallelNotice parallel={parallel} online={online} />
        {(notice || connection === "offline") && (
          <div className="chat-notice" role="status">
            <span>{notice || "暂时无法连接云仪。"}</span>
            {connection === "offline" && (
              <Button variant="bare" className="quiet" onClick={() => void connect(true)}>
                重新连接
              </Button>
            )}
            {notice && <Button variant="bare" type="button" className="quiet" onClick={() => {setNotice("");setContentChoices(null);}}>关闭提示</Button>}
          </div>
        )}
        {online && <span className="sr-only">本地核心已连接</span>}
        <PendingDecisions thread={thread} data={data} reading={reading} visible={panel === "对话"}
          startupDecision={startupDecision} clearStartup={() => setStartupAttention(undefined)}
          openModal={openModal} locate={locate} />
        <CommandStatus stream={stream} online={online} sending={sending || workspacePending || foregroundWaiting}
          local={local}
          question={activeCommand} step={activeStep}
          waiting={foregroundWaiting} count={commandCount}
          background={backgroundHandoff}
          onStop={id=>{
            editor.current?.focus({preventScroll:true});
            return stopReply(id);
          }}
          onTasks={()=>openUtility({kind:"tasks"})}
          onBackground={key => openBackground(key.slice(key.indexOf(":") + 1))} />
        <ComposerForm composer={composer} attachments={attachments} editor={editor} busy={busy}
          offlineBlocked={offlineBlocked}
          placeholder={activeTable ? "筛选或询问这份表格…" : !utility && !focusedPreview && rootWorkspace ? "继续调整这项分析…" : "输入指令或提问…"}
          acceptsAppend={taskStructured?.acceptsAppend} submit={submit}>
          {(focus || panelFocus || ((taskWorkbench || taskStructured) && !rootWorkspace)) && (
            <div className="references">
              {taskStructured && !rootWorkspace && !focus && !panelFocus && (
                <Button variant="bare" type="button" className="reference" aria-label="退出当前分析"
                  onClick={clearAnalysis}>当前分析 · {taskStructured.title} ×</Button>
              )}
              {taskWorkbench && !rootWorkspace && !focus && !panelFocus && (
                <Button variant="bare" type="button" className="reference" aria-label="退出当前分析"
                  onClick={clearAnalysis}>当前分析 · {taskWorkbench.metric === "gni" ? "人均国民总收入" : "人均 GDP"} ×</Button>
              )}
              {focus && (
                <Button variant="bare"
                  className="reference"
                  type="button"
                  onClick={() => setFocus(null)}
                >
                  {focus} ×
                </Button>
              )}
              {panelFocus && (
                <Button variant="bare"
                  className="reference panel-focus"
                  type="button"
                  onClick={clearPanelFocus}
                  aria-label="移除界面焦点"
                >
                  界面：{panelFocus.label} ×
                </Button>
              )}
            </div>
          )}
        </ComposerForm>
        </div>
      </main>
      {settingsOpened && (
        <Suspense fallback={<div className="preferences-loading" />}>
          <Preferences
            open={panel === "设置"}
            {...preferences}
            connection={connection}
            retry={() => void connect(true)}
            onClose={backToChat}
          />
        </Suspense>
      )}
      {online && modals.length > 0 && mobileClient() && <div className="mobile-approval" role="status">此操作需要在电脑端确认。<Button onClick={closeModal}>知道了</Button></div>}
      {import.meta.env.MODE !== "android" && online && modals.length > 0 && !mobileClient() && (
        <ModalHost
          surface={modals[0]}
          busy={busy}
          pendingAction={pendingSurfaceAction?.id === modals[0].id ? pendingSurfaceAction.action : undefined}
          act={(action, extra) => act(modals[0], action, extra)}
          onClose={closeModal}
          error={surfaceError?.id === modals[0].id ? surfaceError.text : undefined}
        />
      )}
    </WorkspaceLayout>
    </WebLinkContext.Provider>
  );
}
