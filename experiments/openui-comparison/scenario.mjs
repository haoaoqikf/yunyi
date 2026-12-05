// 不接模型、不读取账户数据。所有渲染器共享一份 10 万元本金及固定年化假设。
export const MIN = 10, MAX = 30, INITIAL = 20;
export const PRIMARY = "年化 7%", SECONDARY = "年化 5%";
export const UNIT = "万元";
export const TABLE_COLUMNS = ["年份", PRIMARY, SECONDARY, "差额"];
export const MODES = ["yunyi", "default", "themed"];
export const modeNames = { yunyi: "云仪现状", default: "OpenUI 默认", themed: "OpenUI · 云仪主题" };
const formatter = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
export const amount = value => formatter.format(value);
export const totalAt = (year, rate) => 10 * (1 + rate) ** year;
export function readout(sample) {
  return [`${sample.year} 年`, amount(sample.primary), amount(sample.secondary), amount(sample.primary - sample.secondary)];
}
export function scenario(years) {
  const samples = Array.from({ length: years + 1 }, (_, year) => ({
    year, primary: totalAt(year, .07), secondary: totalAt(year, .05),
  }));
  const half = Math.floor(years / 2);
  const latest = samples[years];
  const early = samples[half].primary - samples[half].secondary;
  const difference = latest.primary - latest.secondary;
  const late = difference - early;
  return {
    years, samples, half, early, late, difference, share: Math.round(late / difference * 100),
    rows: [samples[0], samples[half], latest].map(readout),
  };
}
