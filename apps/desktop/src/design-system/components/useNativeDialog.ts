import { useLayoutEffect, useRef } from "react";

/** 原生模态负责圈定焦点；DOM 测试环境只需要打开语义。 */
export function useNativeDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    }
    return () => {
      if (!element.open) return;
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
    };
  }, []);
  return dialog;
}
