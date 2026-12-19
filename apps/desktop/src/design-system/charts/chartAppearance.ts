import type { ChartColors } from "./theme";

export type NamedColor = "blue" | "orange" | "teal" | "purple" | "neutral";
export type ChartAppearance = {
  palette?: NamedColor | "cool" | "warm";
  colorBy?: "uniform" | "series" | "category";
  color?: string;
  colors?: Record<string, string>;
  highlight?: string;
  labels?: "auto" | "all" | "focus" | "none";
  legend?: boolean;
  grid?: boolean;
  density?: "compact" | "regular";
  lineStyle?: "solid" | "dashed" | "dotted";
  pointShape?: "circle" | "square" | "diamond";
  fill?: "solid" | "satin" | "light" | "medium";
  ringSize?: "small" | "medium" | "large";
  colorScale?: "sequential" | "diverging";
  center?: number;
};

const named = ["blue", "orange", "teal", "purple"] as const;
const rgb = (value: string) => {
  if (/^#[0-9a-f]{6}$/i.test(value)) return [1, 3, 5].map(i => Number.parseInt(value.slice(i, i + 2), 16));
  if (!/^rgb\(/.test(value)) return undefined;
  const values = value.match(/[\d.]+/g)?.map(Number);
  return values?.length === 3 ? values : undefined;
};
const luminance = (channels: number[]) => channels.reduce((result, value, i) => {
  const n = value / 255;
  return result + [0.2126, 0.7152, 0.0722][i]! * (n <= 0.04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
}, 0);

export function mixChartColor(value: string, surface: string, weight: number) {
  const foreground = rgb(value), background = rgb(surface);
  return foreground && background
    ? `rgb(${foreground.map((n, i) => Math.round(n * weight + background[i]! * (1 - weight))).join(", ")})`
    : value;
}

export function readableChartColor(value: string, colors: ChartColors) {
  const fallback = colors.ink;
  if (colors.forcedColors) return fallback;
  const alias = value === "gray" ? "neutral" : value;
  const extra = Object.hasOwn(colors.named, alias) ? colors.named[alias as keyof ChartColors["named"]] : undefined;
  const token = named.find(name => name === value);
  if (token) return colors.bars[token].strong;
  if (!extra && !/^#[0-9a-f]{6}$/i.test(value)) return undefined;
  value = extra ?? value;
  const channels = rgb(value);
  if (!channels) return value;
  const surface = rgb(colors.surface) ?? rgb(colors.canvas);
  if (!surface) return value;
  const background = luminance(surface);
  const contrast = (current: number[]) => {
    const light = luminance(current);
    return (Math.max(light, background) + .05) / (Math.min(light, background) + .05);
  };
  if (contrast(channels) >= 3) return value;
  const goal = background > .24 ? 0 : 255;
  for (let weight = .08; weight <= 1.01; weight += .08) {
    const next = channels.map(x => Math.round(x * (1 - weight) + goal * weight));
    if (contrast(next) >= 3) return `rgb(${next.join(", ")})`;
  }
  return fallback;
}

export function chartColorPicker(appearance: ChartAppearance | undefined, colors: ChartColors, defaults: string[]) {
  const palette = appearance?.palette;
  const following: NamedColor[] = palette === "cool" ? ["blue", "teal", "purple", "orange"]
    : palette === "warm" ? ["orange", "purple", "blue", "teal"]
      : palette ? [palette, ...named.filter(key => key !== palette)] : [];
  const shades = following.length
    ? following.map(key => readableChartColor(key, colors) ?? colors.ink)
    : defaults;
  const base = appearance?.color && readableChartColor(appearance.color, colors);
  return (index: number, key?: string) => {
    const match = key === undefined || !appearance?.colors || !Object.hasOwn(appearance.colors, key)
      ? undefined : appearance.colors[key];
    const override = match ? readableChartColor(match, colors) : undefined;
    if (override) return override;
    const at = appearance?.colorBy === "uniform" ? 0 : index;
    return (at === 0 && base) || shades[at % shades.length] || colors.ink;
  };
}

/** Scale roles retain their meaning when a content palette chooses a different high swatch. */
export function chartHeatPalette(appearance: ChartAppearance | undefined, colors: ChartColors) {
  const diverging = appearance?.colorScale === "diverging";
  const scale = diverging ? colors.diverging : colors.continuous;
  if (colors.forcedColors || (!appearance?.color && !appearance?.palette)) return scale;
  const high = chartColorPicker(appearance, colors, [scale.at(-1)!])(0);
  if (!diverging) return [scale[0]!, high];
  return [scale[0] === high ? colors.bars.purple.strong : scale[0]!, scale[1]!, high];
}
