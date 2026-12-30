import { EnteringRail } from "../design-system/SurfaceMotion";
import type { WorkspaceProgress } from "../workspaceTask";
import { Component } from "react";
import type { ComponentPropsWithoutRef, RefObject } from "react";
import { readAnchor, restoreReadingAnchor } from "./useWorkspaceSurfaces";

type WorkspaceLayoutProps = ComponentPropsWithoutRef<"div"> & {
  root: RefObject<HTMLDivElement | null>;
  thread: RefObject<HTMLElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  showProgress: boolean;
  expanded: boolean;
  dialogOpen: boolean;
  followTail: RefObject<boolean>;
};

/** 上下文卡片增减时保留阅读位置；展开与收起由内容宿主处理。 */
export class WorkspaceLayout extends Component<WorkspaceLayoutProps> {
  private beforeDialog: HTMLElement | null = null;

  getSnapshotBeforeUpdate(previous: WorkspaceLayoutProps) {
    if (!previous.dialogOpen && this.props.dialogOpen) {
      const focused = document.activeElement;
      this.beforeDialog = focused instanceof HTMLElement && this.props.root.current?.contains(focused)
        ? focused : null;
    }
    if (previous.showProgress === this.props.showProgress
        || previous.expanded || this.props.expanded) return null;
    const thread = this.props.thread.current;
    if (!thread || thread.closest("[hidden]")) return null;
    return {
      anchor: readAnchor(thread),
      tail: this.props.followTail.current,
      progressFocused: Boolean(document.activeElement?.closest(".workspace-progress")),
    };
  }

  componentDidUpdate(_previous: WorkspaceLayoutProps, _state: unknown,
    saved: ReturnType<WorkspaceLayout["getSnapshotBeforeUpdate"]>) {
    const { thread, editor, dialogOpen, showProgress, expanded, root } = this.props;
    if (_previous.dialogOpen && !dialogOpen) {
      const prior = this.beforeDialog;
      this.beforeDialog = null;
      const fallback = expanded ? root.current?.querySelector<HTMLButtonElement>(".resource-panel:not([hidden]) button[aria-label='收起']") : editor.current;
      (prior?.isConnected && !prior.closest("[hidden]") ? prior : fallback)?.focus({ preventScroll: true });
    }
    if (!saved) return;
    const scroll = thread.current;
    if (scroll && !scroll.closest("[hidden]")) {
      if (saved.tail) scroll.scrollTop = scroll.scrollHeight;
      else if (saved.anchor) restoreReadingAnchor(scroll, saved.anchor);
    }
    if (!showProgress && !dialogOpen && saved.progressFocused && !editor.current?.closest("[hidden]"))
      editor.current?.focus({ preventScroll: true });
  }

  render() {
    const { root, thread, editor, showProgress: _showProgress, expanded, dialogOpen, followTail, ...props } = this.props;
    return <div {...props} ref={root} data-content-mode={expanded ? "expanded" : "inline"} />;
  }
}

export function WorkspaceProgressSummary({ progress }: {progress: WorkspaceProgress[]}) {
  if (!progress.length) return null;
  return <EnteringRail className="workspace-progress" aria-label="任务进度">
    <h2>任务进度</h2>
    <ul>{progress.map(item => <li key={item.key} data-task-key={item.key} data-task-version={item.version}>
      <strong title={item.title}>{item.title}</strong><small>{item.detail}</small>
    </li>)}</ul>
  </EnteringRail>;
}
