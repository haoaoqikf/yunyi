import { invoke } from "@tauri-apps/api/core";
import { useMemo, useSyncExternalStore } from "react";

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
  const queries = ["(prefers-color-scheme: dark)", "(forced-colors: active)"].map((query) => window.matchMedia?.(query));
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-appearance"],
  });
  queries.forEach((query) => query?.addEventListener?.("change", update));
  return () => {
    observer.disconnect();
    queries.forEach((query) => query?.removeEventListener?.("change", update));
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

function chartTheme() {
  return [isDark(), !!window.matchMedia?.("(forced-colors: active)").matches].join(":");
}

function readChartTheme() {
  // Canvas 不能直接使用 CSS 自定义属性；在当前外观下将颜色解析为实际值。
  const probe = document.createElement("span");
  probe.hidden = true;
  probe.style.forcedColorAdjust = "none";
  document.body.append(probe);
  const color = (variable: string) => {
    probe.style.color = "var(" + variable + ")";
    return getComputedStyle(probe).color;
  };
  try {
    return {
      line: color("--data-primary"),
      selected: color("--warning"),
      caption: color("--muted"),
      grid: color("--data-grid"),
      surface: color("--surface"),
      ink: color("--ink"),
      fontFamily: getComputedStyle(probe).fontFamily,
      series: ["--data-primary", "--data-secondary", "--data-tertiary", "--data-quaternary"].map(color),
    };
  } finally {
    probe.remove();
  }
}

export function useChartColors() {
  const theme = useSyncExternalStore(subscribeAppearance, chartTheme);
  return useMemo(readChartTheme, [theme]);
}
