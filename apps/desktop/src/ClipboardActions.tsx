import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./design-system/components/Button";
import { Icon } from "./design-system/icons/Icon";
import "./clipboard-actions.css";

async function writeClipboard(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    // WebView2 或当前页面不提供 Clipboard API 时，仍可用用户触发的浏览器复制。
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = window.getSelection();
  const ranges = selection && Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange());
  const scratch = document.createElement("textarea");
  scratch.className = "clipboard-scratch";
  scratch.tabIndex = -1;
  scratch.setAttribute("aria-hidden", "true");
  scratch.value = value;
  (previous?.closest("[role=dialog][data-state=open]") ?? document.body).appendChild(scratch);
  try {
    scratch.focus({ preventScroll: true });
    scratch.select();
    if (!document.execCommand("copy")) throw new Error("无法复制");
  } finally {
    scratch.remove();
    previous?.focus({ preventScroll: true });
    if (selection && ranges?.length) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}

const ignored = "button, img, svg, figure, [hidden], .resource-loading, .resource-missing";
const block = /^(P|H[1-6]|BLOCKQUOTE|DIV|SECTION|PRE|OL|UL|TABLE|HR)$/;

function prose(children: Iterable<Node>): string {
  const pieces: string[] = [];
  let inline = "";
  function flush() {
    if (inline.trim()) pieces.push(inline.trim());
    inline = "";
  }
  for (const child of children) {
    if (child.nodeType === Node.TEXT_NODE) {
      inline += child.textContent ?? "";
      continue;
    }
    if (!(child instanceof HTMLElement) || child.matches(ignored)) continue;
    const tag = child.tagName;
    if (tag === "BR") {
      inline += "\n";
    } else if (block.test(tag)) {
      flush();
      if (tag === "PRE") {
        pieces.push((child.textContent ?? "").replace(/\n$/, ""));
      } else if (child instanceof HTMLTableElement) {
        pieces.push(Array.from(child.rows, (row) =>
          Array.from(row.cells, (cell) => prose(cell.childNodes)).join("\t")).join("\n"));
      } else if (tag === "UL" || tag === "OL") {
        const start = child instanceof HTMLOListElement ? child.start : 1;
        pieces.push(Array.from(child.children, (item, index) => {
          const bullet = tag === "OL" ? `${start + index}. ` : "• ";
          return bullet + prose(item.childNodes).replace(/\n/g, "\n   ");
        }).join("\n"));
      } else {
        pieces.push(prose(child.childNodes));
      }
    } else {
      // Markdown 内联标签和链接仅复制可见文案，不复制底层资源地址。
      inline += inlineText(child);
    }
  }
  flush();
  return pieces.filter(piece => piece.trim()).join("\n\n");
}

function inlineText(element: HTMLElement): string {
  return Array.from(element.childNodes, child => {
    if (child.nodeType === Node.TEXT_NODE) return child.textContent ?? "";
    if (!(child instanceof HTMLElement) || child.matches(ignored)) return "";
    if (child.tagName === "BR") return "\n";
    return inlineText(child);
  }).join("");
}

export function MessageCopy({ author }: { author: "user" | "assistant" }) {
  const ref = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState("");
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    const message = ref.current?.closest<HTMLElement>("article[data-author]");
    if (!message) return;
    // 只读渲染后的回答文字，不读取消息 payload、图形协议或操作卡片。
    const value = Array.from(message.querySelectorAll<HTMLElement>("[data-message-copy-body]"), node =>
      author === "user" ? (node.textContent ?? "") : prose(node.childNodes),
    ).filter(text => text.trim()).join("\n\n");
    window.clearTimeout(timer.current);
    if (!value) {
      setStatus("没有可复制的正文");
    } else {
      try {
        await writeClipboard(value);
        setStatus("已复制");
      } catch {
        setStatus("复制失败");
      }
    }
    timer.current = window.setTimeout(() => setStatus(""), 1800);
  }
  const label = author === "user" ? "复制提问" : "复制回答";
  return (
    <div className="message-copy" data-feedback={status ? "" : undefined}>
      <Button ref={ref} variant="quiet" onClick={() => void copy()} aria-label={label} title={status || label}>
        <Icon name={status === "已复制" ? "check" : "copy"} size="tiny" />
      </Button>
      <span className={!status || status === "已复制" ? "sr-only" : undefined} role="status">{status}</span>
    </div>
  );
}

type MenuState = {
  text: string;
  x: number;
  y: number;
  portal: HTMLElement;
  previous: HTMLElement | null;
};

function currentSelection(event: MouseEvent): MenuState | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const keyboard = event.clientX === 0 && event.clientY === 0;
  const active = document.activeElement;
  const previous = active instanceof HTMLElement ? active : null;
  const portal = target.closest<HTMLElement>("[role=dialog][data-state=open]") ?? document.body;
  function forText(text: string, bounds: DOMRect): MenuState {
    return {
      text,
      x: keyboard ? bounds.left : event.clientX,
      y: keyboard ? bounds.bottom : event.clientY,
      portal,
      previous,
    };
  }
  if (target instanceof HTMLInputElement && target.type === "password") return null;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart, end = target.selectionEnd;
    const value = start == null || end == null ? "" : target.value.slice(start, end);
    return value.trim() ? forText(value, target.getBoundingClientRect()) : null;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.toString().trim()) return null;
  const range = selection.getRangeAt(0);
  const hit = Array.from(range.getClientRects()).find(rect =>
    event.clientX >= rect.left - 1 && event.clientX <= rect.right + 1 &&
    event.clientY >= rect.top - 1 && event.clientY <= rect.bottom + 1);
  if (keyboard ? !range.intersectsNode(target) : !hit) return null;
  return forText(selection.toString(), range.getBoundingClientRect());
}

function positionMenu(element: HTMLDivElement | null, menu: MenuState | null) {
  if (!element || !menu) return;
  const { width, height } = element.getBoundingClientRect();
  element.style.left = Math.max(6, Math.min(menu.x, window.innerWidth - width - 6)) + "px";
  element.style.top = Math.max(6, Math.min(menu.y, window.innerHeight - height - 6)) + "px";
}

export function CopyContextMenu() {
  const node = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const live = useRef<MenuState | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [status, setStatus] = useState("");
  const announcement = useRef<number | undefined>(undefined);
  const close = (restore: boolean) => {
    const previous = live.current?.previous;
    live.current = null;
    setMenu(null);
    if (restore) previous?.focus({ preventScroll: true });
  };
  useEffect(() => {
    function show(event: MouseEvent) {
      event.preventDefault();
      if (node.current?.contains(event.target as Node)) return;
      const next = currentSelection(event);
      live.current = next;
      setMenu(next);
    }
    function outside(event: PointerEvent) {
      if (live.current && !node.current?.contains(event.target as Node)) close(false);
    }
    function key(event: KeyboardEvent) {
      if (!live.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      } else if (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
        && event.key.toLowerCase() === "c" && node.current?.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void copy();
      } else if (event.key === "Tab") {
        close(true);
      }
    }
    const dismiss = () => { if (live.current) close(false); };
    // 实际滚轮/触控会关闭菜单；程序化滚动和延迟的滚动事件不会误关选区菜单。
    document.addEventListener("contextmenu", show, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("wheel", dismiss, { passive: true, capture: true });
    window.addEventListener("touchmove", dismiss, { passive: true, capture: true });
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("contextmenu", show, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("wheel", dismiss, true);
      window.removeEventListener("touchmove", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
      window.clearTimeout(announcement.current);
    };
  }, []);
  useLayoutEffect(() => {
    positionMenu(node.current, menu);
    if (!menu) return;
    button.current?.focus({ preventScroll: true });
    // Windows 右键松开后的默认光标定位可能在菜单提交后覆盖焦点。
    const frame = requestAnimationFrame(() => {
      if (live.current === menu) button.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [menu]);
  async function copy() {
    const opened = live.current;
    if (!opened?.text) return;
    try {
      await writeClipboard(opened.text);
      setStatus("已复制所选文字");
    } catch {
      setStatus("复制失败");
    } finally {
      // Clipboard acknowledgement can arrive after a different selection
      // menu opened. Only the original button may close/restore its menu.
      if (live.current === opened) close(true);
      window.clearTimeout(announcement.current);
      announcement.current = window.setTimeout(() => setStatus(""), 1600);
    }
  }
  return (
    <>
      <span className="sr-only" role="status">{status}</span>
      {menu && createPortal(
        <div ref={node} className="selection-copy-menu" role="menu" aria-label="所选文字">
          <Button ref={button} variant="quiet" role="menuitem" onClick={() => void copy()}>
            <Icon name="copy" size="tiny" /><span>复制</span><kbd aria-hidden="true">Ctrl+C</kbd>
          </Button>
        </div>, menu.portal)}
    </>
  );
}
