import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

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

function subscribeAppearance(update: () => void) {
  const preference = window.matchMedia?.("(prefers-color-scheme: dark)");
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-appearance"],
  });
  preference?.addEventListener?.("change", update);
  return () => {
    observer.disconnect();
    preference?.removeEventListener?.("change", update);
  };
}

function rgb(color: string) {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  return channels?.slice(1).map(Number);
}

export function syncNativeTitlebar(toolbar: HTMLElement) {
  if (!("__TAURI_INTERNALS__" in window)) return;
  const update = () => {
    const style = getComputedStyle(toolbar);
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

function isDark() {
  const selected = document.documentElement.dataset.appearance;
  return (
    selected === "dark" ||
    (selected !== "light" &&
      !!window.matchMedia?.("(prefers-color-scheme: dark)").matches)
  );
}

export function useChartColors() {
  const dark = useSyncExternalStore(subscribeAppearance, isDark);
  return dark
    ? {
        line: "#8aafff",
        selected: "#f3c489",
        caption: "#b7bac2",
        grid: "#3b3e43",
        surface: "#202124",
        ink: "#f1f1f1",
        series: ["#8aafff", "#f3c489", "#7fc79b", "#c9a6f2"],
      }
    : {
        line: "#2563eb",
        selected: "#955b1d",
        caption: "#60656f",
        grid: "#e2e4e8",
        surface: "#ffffff",
        ink: "#171717",
        series: ["#2563eb", "#a95c17", "#267a56", "#7946ae"],
      };
}
