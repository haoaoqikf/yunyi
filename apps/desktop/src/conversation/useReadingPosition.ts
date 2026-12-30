import type { ChatMessage } from "../contracts/conversation";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { restoreReadingAnchor, type ReadingAnchor } from "../workspace/useWorkspaceSurfaces";

// 首次按需加载时，先等正文替换占位，再测量整页高度或定位历史消息。
function afterReplyLoad(view: HTMLElement, position: () => void) {
  if (!view.querySelector("[data-reply-loading]")) return position();
  const observer = new MutationObserver(() => {
    if (view.querySelector("[data-reply-loading]")) return;
    observer.disconnect();
    if (!view.closest("[hidden]")) position();
  });
  observer.observe(view, { childList: true, subtree: true });
  return () => observer.disconnect();
}

export function useReadingPosition({
  thread, followTail, restoreScroll, messages, anchor, panel, focusedPreview, analysisView, utility, transcript,
}: {
  thread: React.RefObject<HTMLElement | null>;
  followTail: React.RefObject<boolean>;
  restoreScroll: React.RefObject<ReadingAnchor | null>;
  messages: readonly ChatMessage[];
  anchor: number | null;
  panel: string;
  focusedPreview: boolean;
  analysisView: boolean;
  utility: object | null;
  transcript: boolean;
}) {
  const positionedAnchor = useRef<number | null>(null);
  const presentedCanvases = useRef(new WeakSet<Element>());
  const anchorVisible =
    anchor !== null && messages.some((m) => m.id === anchor);
  useEffect(() => {
    if (!anchorVisible || panel !== "对话") {
      positionedAnchor.current = null;
      return;
    }
    if (focusedPreview || !thread.current || positionedAnchor.current === anchor) return;
    return afterReplyLoad(thread.current, () => {
      positionedAnchor.current = anchor;
      document.getElementById("msg-" + anchor)?.scrollIntoView({ block: "center" });
    });
  }, [anchor, anchorVisible, panel, focusedPreview, thread]);
  const lastMessage = messages.at(-1);
  const followOutput = useCallback(() => {
    const view = thread.current;
    if (panel !== "对话" || anchor !== null || !view || view.closest("[hidden]")) return;
    const answer = !transcript && view.querySelector(':scope > article[data-result="answer"]:last-of-type');
    const canvas = answer && answer.querySelector(':scope > [data-spatial-page]');
    if (canvas && !presentedCanvases.current.has(canvas)) {
      presentedCanvases.current.add(canvas);
      // A canvas has an opening view. Growing detail must not make it open
      // showing references. A reader who already scrolled owns the position.
      if (followTail.current) {
        followTail.current = false;
        view.scrollTop += canvas.getBoundingClientRect().top - view.getBoundingClientRect().top;
      }
      return;
    }
    if (canvas && answer && answer.getAttribute("data-status") === "生成中") return;
    if (followTail.current) view.scrollTop = view.scrollHeight;
  }, [anchor, panel, transcript, thread, followTail]);
  useLayoutEffect(() => {
    if (panel !== "对话" || focusedPreview || !thread.current || thread.current.closest("[hidden]")) return;
    const view = thread.current;
    if (anchor !== null && !restoreScroll.current) return;
    return afterReplyLoad(view, () => {
      const saved = restoreScroll.current;
      restoreScroll.current = null;
      if (!saved || !restoreReadingAnchor(view, saved)) followOutput();
    });
  }, [anchor, messages, lastMessage?.status, followOutput, panel, focusedPreview, analysisView, utility, transcript, thread, restoreScroll]);

  return followOutput;
}
