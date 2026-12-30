import type { Surface } from "./contracts/conversation";
import { useLayoutEffect, useRef } from "react";
import { Sheet } from "./design-system/components/Sheet";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import { SurfaceHost, type Act } from "./SurfaceHost";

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
  pendingAction,
  onClose,
  error,
}: {
  surface: Surface;
  act: Act;
  busy: boolean;
  pendingAction?: string;
  onClose: () => void;
  error?: string;
}) {
  const close = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    // Disabled decision buttons should not lose keyboard focus to the page.
    close.current?.focus();
  }, [surface.id, pendingAction]);

  return (
    <Sheet className="surface-modal" label="需要你确认" close={onClose}>
      <Button
        ref={close} data-initial-focus
        variant="quiet"
        type="button"
        className="surface-modal-close"
        aria-label="关闭"
        onClick={onClose}
      >
        <Icon name="close" size="toolbar" />
      </Button>
      <SurfaceHost surface={surface} act={act} busy={busy} pendingAction={pendingAction} />
      {error && <p role="alert">{error}</p>}
    </Sheet>
  );
}
