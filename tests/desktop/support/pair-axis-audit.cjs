const assert = require("node:assert/strict");

// The fixture supplies independent x values; measure the row, not data-scale equality.
// A category-only bar chart must not acquire a made-up x-axis title.
const specifications = {
  P001: {ticks: ["10", "10"], titles: ["上线后（天）", "上线后（天）"]},
  P002: {ticks: ["10", "北区仓"]},
  P003: {ticks: ["10", "四月"], titles: ["上线后（天）", "月份"]},
  P004: {ticks: ["10", "50"], titles: ["上线后（天）", "运距（公里）"]},
  P007: {ticks: ["10", "四月"], titles: ["上线后（天）", "月份"], legend: "实际发运"},
  P008: {ticks: ["10", "5.4"], titles: ["上线后（天）", "签收耗时（小时）"]},
  P010: {ticks: ["10", "北区仓"], titles: ["上线后（天）", "仓库"]},
  P012: {ticks: ["10", "期初"], titles: ["上线后（天）", "变动项"]},
};

function watchChartText() {
  const painted = new WeakMap();
  window.__chartTextForAudit = painted;
  const context = CanvasRenderingContext2D.prototype;
  const original = context.fillText;
  context.fillText = function(text, x, y, ...options) {
    if (this.canvas.closest(".panel-chart")) {
      const transform = this.getTransform();
      const point = transform.transformPoint({x, y});
      // ChartView scales the drawing canvas with the device pixel ratio.
      const list = painted.get(this.canvas) ?? new Map();
      list.set(String(text), point.y / devicePixelRatio);
      painted.set(this.canvas, list);
    }
    return original.call(this, text, x, y, ...options);
  };
}

async function checkPeerXAxis(panel, id) {
  const {ticks, titles, legend} = specifications[id];
  const shot = await panel.evaluate((root, spec) => {
    const figures = [...root.querySelectorAll("figure")];
    const findY = (figure, label) => {
      const elements = [...figure.querySelectorAll(
        "svg[role=img] text, svg[role=img] foreignObject, .plot svg text, .chart-axis-x, .openui-cartesian-x-axis-label"
      )];
      for (const element of elements) {
        if (element.textContent.trim() !== label) continue;
        const r = element.getBoundingClientRect();
        if (r.height > 0) return r.top + r.height / 2;
      }
      for (const canvas of figure.querySelectorAll(".plot canvas")) {
        const value = window.__chartTextForAudit?.get(canvas)?.get(label);
        if (typeof value === "number") return canvas.getBoundingClientRect().top + value;
      }
      return null;
    };
    return {
      ticks: spec.ticks.map((label,i)=>findY(figures[i],label)),
      titles: spec.titles?.map((label,i)=>findY(figures[i],label)),
      legend: spec.legend ? findY(figures[1],spec.legend) : undefined,
    };
  },{ticks,titles,legend});
  const compare = (lines,name) => {
    assert(lines.every(Number.isFinite), `${id} 缺少实际绘制的${name}：${JSON.stringify(lines)}`);
    const delta = Math.abs(lines[0] - lines[1]);
    assert(delta <= 4, `${id} ${name}错行 ${delta.toFixed(1)}px`);
    return +delta.toFixed(1);
  };
  const tickDelta = compare(shot.ticks,"横轴刻度");
  const titleDelta = titles ? compare(shot.titles,"横轴标题") : undefined;
  if (legend) assert(Number.isFinite(shot.legend) && shot.legend - shot.titles[1] >= 16, "图例需在横轴标题下单独留出一行");
  return {tickDelta,titleDelta};
}
checkPeerXAxis.covers = id => Object.hasOwn(specifications,id);

module.exports = {watchChartText,checkPeerXAxis};
