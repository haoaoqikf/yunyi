export async function writeClipboard(value: string) {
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
