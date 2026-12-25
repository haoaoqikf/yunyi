import { mobileClient } from "./clientHost";
import { invoke } from "@tauri-apps/api/core";
import { subscribeAppearance } from "./design-system/appearance";

export type Appearance = "system" | "light" | "dark";
const key = "yunyi.appearance";

export function readAppearance(): Appearance {
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") return value;
  } catch {
    // 受限的浏览器配置仍能使用系统外观。
  }
  return "system";
}

export function applyAppearance(appearance: Appearance) {
  document.documentElement.dataset.appearance = appearance;
}

export function saveAppearance(appearance: Appearance) {
  applyAppearance(appearance);
  try {
    localStorage.setItem(key, appearance);
  } catch {
    // 外观在当前窗口继续生效。
  }
}

function rgb(color: string) {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  return channels?.slice(1).map(Number);
}

export function syncNativeTitlebar(palette: HTMLElement) {
  if (mobileClient() || !("__TAURI_INTERNALS__" in window)) return;
  const update = () => {
    // The dedicated opaque palette resolves independently of transparent web chrome.
    const style = getComputedStyle(palette);
    const caption = rgb(style.backgroundColor);
    const text = rgb(style.color);
    if (caption && text) {
      void invoke("sync_titlebar", { caption, text }).catch((error) => {
        console.warn("无法同步 Windows 标题栏颜色", error);
      });
    }
  };
  update();
  return subscribeAppearance(update);
}
