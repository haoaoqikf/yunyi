import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { SurfaceHost, type Act } from "./SurfaceHost";
import type { Surface } from "./client";

/**
 * 弹窗承载：一次只呈现一个实例，关闭不等于拒绝。
 *
 * 关闭只结束呈现并把实例留在原消息位置，用户仍可从那里继续处理；
 * 焦点先落在关闭上，避免回车顺手执行。
 */
export function ModalHost({
  surface,
  act,
  busy,
  onClose,
  error,
}: {
  surface: Surface;
  act: Act;
  busy: boolean;
  onClose: () => void;
  error?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // 已经打开的对话框再次 showModal 会抛错，先看状态。
    if (!element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    }
    return () => {
      if (typeof element.close === "function" && element.open) element.close();
    };
  }, []);

  useEffect(() => {
    // 队列推进到下一个实例时，焦点仍停在关闭上。
    close.current?.focus();
  }, [surface.id]);

  return (
    <dialog
      ref={dialog}
      className="surface-modal"
      aria-label="需要你确认"
      onCancel={(event) => {
        // Esc 只是关闭，不代替用户作出决定。
        event.preventDefault();
        onClose();
      }}
    >
      <button
        ref={close}
        type="button"
        className="quiet surface-modal-close"
        aria-label="关闭"
        onClick={onClose}
      >
        <X size={16} aria-hidden="true" />
      </button>
      <SurfaceHost surface={surface} act={act} busy={busy} />
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
