import { useMemo, useSyncExternalStore } from "react";
import { subscribeAppearance } from "../appearance";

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
      caption: color("--muted"),
      grid: color("--data-grid"),
      surface: color("--surface"),
      ink: color("--ink"),
      fontFamily: getComputedStyle(probe).fontFamily,
      series: ["--data-primary", "--data-secondary", "--data-tertiary", "--data-quaternary"].map(color),
      stageOutline: color("--data-stage-outline"),
      stages: ["--data-stage-1", "--data-stage-2", "--data-stage-3", "--data-stage-4"].map(color),
    };
  } finally {
    probe.remove();
  }
}

export function useChartColors() {
  const theme = useSyncExternalStore(subscribeAppearance, chartTheme);
  return useMemo(readChartTheme, [theme]);
}

export type ChartColors = ReturnType<typeof useChartColors>;

export function chartText(colors: ChartColors, color = colors.caption) {
  return { fontSize: 13, lineHeight: 20, fontFamily: colors.fontFamily, color };
}

export function chartTooltip(colors: ChartColors) {
  return {
    renderMode: "richText" as const,
    confine: true,
    backgroundColor: colors.surface,
    borderColor: colors.grid,
    borderWidth: 1,
    padding: [8, 12],
    textStyle: chartText(colors, colors.ink),
  };
}

/** Choose opaque ink against the resolved RGB fill, not against the page theme. */
export function inkOnChartFill(fill: string) {
  const channels = fill.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length !== 3) return "#000";
  const linear = channels.map(channel => {
    const srgb = channel / 255;
    return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
  });
  const luminance = .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? "#000" : "#fff";
}
