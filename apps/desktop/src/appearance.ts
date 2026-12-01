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
        line: "#a6c7ff",
        selected: "#f2c487",
        caption: "#b6b9c5",
        grid: "#444650",
      }
    : {
        line: "#165dce",
        selected: "#955b1d",
        caption: "#555a66",
        grid: "#e2e3e9",
      };
}
