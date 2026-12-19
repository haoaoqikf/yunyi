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
  probe.style.font = "var(--text-secondary) var(--font-ui)";
  document.body.append(probe);
  const resolve = (value: string) => {
    probe.style.color = value;
    const resolved = getComputedStyle(probe).color;
    // CSS color-mix serializes as color(srgb …); zrender's interactive states expect rgb().
    const srgb = /^color\(srgb ([^ ]+) ([^ ]+) ([^)]+)\)$/.exec(resolved);
    return srgb ? `rgb(${srgb.slice(1).map(value => Math.round(Number(value) * 255)).join(", ")})` : resolved;
  };
  const color = (variable: string) => resolve(`var(${variable})`);
  const series = ["--data-primary", "--data-secondary", "--data-tertiary", "--data-quaternary"];
  try {
    const font = getComputedStyle(probe);
    return {
      fontFamily: font.fontFamily,
      fontSize: Number.parseFloat(font.fontSize) || 13,
      lineHeight: Number.parseFloat(font.lineHeight) || 20,
      forcedColors: !!window.matchMedia?.("(forced-colors: active)").matches,
      bars: Object.fromEntries((["blue", "orange", "teal", "purple"] as const).map(name => [name, {
        strong: color(`--data-bar-${name}`),
        satin: resolve(`color-mix(in srgb, var(--data-bar-${name}) 84%, var(--figure-surface))`),
        quiet: name === "purple" ? color("--data-bar-purple-quiet") : resolve(`color-mix(in srgb, var(--data-bar-${name}) var(--data-bar-quiet-weight), var(--figure-surface))`),
      }])) as Record<"blue" | "orange" | "teal" | "purple", { strong: string; quiet: string; satin: string }>,
      named: {
        green: color("--data-green"), red: color("--data-red"), yellow: color("--data-yellow"),
        pink: color("--data-pink"), neutral: color("--data-neutral"),
      },
      continuous: [color("--data-continuous-low"), color("--data-continuous-high")],
      diverging: [color("--data-diverging-negative"), color("--data-diverging-center"), color("--data-diverging-positive")],
      change: { gain: color("--data-change-gain"), loss: color("--data-change-loss") },
      line: color("--data-primary"),
      readingLine: color("--data-reading-line"),
      caption: color("--muted"),
      grid: resolve("var(--yy-plot-rule, var(--data-grid))"),
      surface: color("--surface"),
      canvas: color("--canvas"),
      ink: color("--ink"),
      series: series.map(color),
      circular: ["--data-pie-iris", "--data-pie-mint", "--data-pie-apricot", "--data-pie-periwinkle"].map(color),
      mixedBar: series.map(variable => resolve(
        `color-mix(in srgb, var(${variable}) var(--data-mixed-fill-weight), var(--figure-surface))`)),
      // Color groups the tiles; large fills should not overpower a neighboring chart.
      treeSwatches: [series[0],series[2],series[1],series[3]].map(variable =>
        [38,29,21].map(strength => resolve(
          `color-mix(in srgb, var(${variable}) ${strength}%, var(--surface))`))),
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
  return { fontSize: colors.fontSize, lineHeight: colors.lineHeight, fontFamily: colors.fontFamily, color };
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
  const channels = /^#[0-9a-f]{6}$/i.test(fill)
    ? [1, 3, 5].map(i => Number.parseInt(fill.slice(i, i + 2), 16))
    : fill.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length !== 3) return "#000";
  const linear = channels.map(channel => {
    const srgb = channel / 255;
    return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
  });
  const luminance = .2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? "#000" : "#fff";
}
