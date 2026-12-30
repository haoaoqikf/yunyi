import type { TimelineData, Surface } from "../contracts/conversation";
import { useCallback, useRef, useState } from "react";
import { call, errorText } from "../client";
import { mergeSurface } from "../surfaceState";

export function useSurfaceQueue(
  invalidatePresentation: () => number,
  setData: React.Dispatch<React.SetStateAction<TimelineData>>,
) {
  const [surfaceError, setSurfaceError] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingSurfaceAction, setPendingSurfaceAction] = useState<{id: string; action: string} | null>(null);
  const activeAction = useRef(false);
  // 弹窗队列：只在本次运行中由新出现的实例填充，重开应用不会自动弹窗。
  const [modals, setModals] = useState<Surface[]>([]);
  const dismissed = useRef(new Set<string>());
  const modalVersions = useRef(new Map<string, Pick<Surface, "revision" | "phase">>());
  const startupModalVersions = useRef(new Map<string, number>());
  const rememberModal = useCallback((surface: Surface) => {
    if (surface.container !== "modal" || surface.kind === "run") return false;
    const previous = modalVersions.current.get(surface.id);
    if (previous && (previous.revision > surface.revision
        || (previous.revision === surface.revision && previous.phase === "settled" && surface.phase === "pending"))) return false;
    modalVersions.current.set(surface.id, { revision: surface.revision, phase: surface.phase });
    return true;
  }, []);
  const enqueue = useCallback((surface: Surface) => {
    if (!rememberModal(surface)) return;
    const pending = surface.phase === "pending" && surface.actions.length > 0;
    if (pending && !dismissed.current.has(surface.id)) invalidatePresentation();
    setModals(current => {
      if (!pending) return current.some(item => item.id === surface.id)
        ? current.filter(item => item.id !== surface.id) : current;
      if (dismissed.current.has(surface.id)) return current;
      return current.some(item => item.id === surface.id)
        ? current.map(item => item.id === surface.id ? surface : item) : [...current, surface];
    });
  }, [invalidatePresentation, rememberModal]);

  async function act(
    surface: Surface,
    action: string,
    extra?: Record<string, unknown>,
  ) {
    const stopping = surface.kind === "run" && action === "stop";
    if (!stopping && activeAction.current) return;
    if (!stopping) {
      activeAction.current = true;
      setBusy(true);
      setPendingSurfaceAction({ id: surface.id, action });
    }
    setSurfaceError(null);
    try {
      // 动作响应带回该实例的最新状态，界面不必为一次点击重取整页时间线。
      const result = await call<{ applied: boolean; surface: Surface }>(
        "surface.act",
        {
          id: surface.id,
          action,
          ...(stopping ? {} : { revision: surface.revision }),
          ...extra,
        },
      );
      setData((current) => ({
        ...current,
        surfaces: mergeSurface(current.surfaces ?? [], result.surface),
      }));
      enqueue(result.surface);
    } catch (e) {
      setSurfaceError({ id: surface.id, text: errorText(e) });
    } finally {
      if (!stopping) {
        activeAction.current = false;
        setBusy(false);
        setPendingSurfaceAction(null);
      }
    }
  }
  function openModal(surface: Surface) {
    dismissed.current.delete(surface.id);
    enqueue(surface);
  }
  function closeModal() {
    const [closed] = modals;
    if (!closed) return;
    dismissed.current.add(closed.id);
    setModals((current) => current.filter((item) => item.id !== closed.id));
  }
  return { modals, enqueue, rememberModal, startupModalVersions, setModals,
    busy, setBusy, activeAction, pendingSurfaceAction, surfaceError, act, openModal, closeModal };
}
