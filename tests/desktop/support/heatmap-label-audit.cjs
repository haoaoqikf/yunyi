const assert = require("node:assert/strict");

const values = ["15", "29", "17", "9", "12", "11", "18", "8"];
function watchHeatmapLabels() {
  const paints = new WeakMap();
  window.__heatmapLabelsForAudit = paints;
  const ctx = CanvasRenderingContext2D.prototype;
  const fillText = ctx.fillText;
  ctx.fillText = function(text, x, y, ...options) {
    if (this.canvas.closest('figure[data-chart-kind="heatmap"]')) {
      const p = this.getTransform().transformPoint({x, y});
      const labels = paints.get(this.canvas) ?? new Map();
      labels.set(String(text), {x:p.x, y:p.y, color:this.fillStyle});
      paints.set(this.canvas, labels);
    }
    return fillText.call(this, text, x, y, ...options);
  };
}
async function checkHeatmapLabels(panel) {
  const plot = panel.locator('figure[data-chart-kind="heatmap"] .plot');
  await panel.page().waitForFunction(labels => [...document.querySelectorAll('figure[data-chart-kind="heatmap"] .plot canvas')]
    .some(canvas => labels.every(label => window.__heatmapLabelsForAudit.get(canvas)?.has(label))), values);
  const data = await plot.evaluate((element, labels) => {
    const canvases = [...element.querySelectorAll("canvas")];
    const glyphLayer = canvases.find(c => labels.every(l => window.__heatmapLabelsForAudit.get(c)?.has(l)));
    if (!glyphLayer) return [];
    const colorProbe = document.createElement("canvas").getContext("2d");
    const paintedLabels = window.__heatmapLabelsForAudit.get(glyphLayer);
    const rgb = color => {
      colorProbe.clearRect(0,0,1,1);
      colorProbe.fillStyle = color;
      colorProbe.fillRect(0,0,1,1);
      return colorProbe.getImageData(0,0,1,1).data;
    };
    const lum = ([r,g,b]) => [r,g,b].map(v => v/255).map(v => v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
      .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
    const rect = glyphLayer.getBoundingClientRect();
    return labels.map(label => {
      const {x,y,color} = paintedLabels.get(label);
      // Sample the neighboring cell fill, at both sides of these one- or two-digit labels.
      const samples = [-13,13].map(dx => {
        const cssX = rect.x + (x+dx)*rect.width/glyphLayer.width;
        const cssY = rect.y + (y-3)*rect.height/glyphLayer.height;
        return [...canvases].reverse().map(c => {
          const r = c.getBoundingClientRect();
          return c.getContext("2d").getImageData(Math.floor((cssX-r.x)*c.width/r.width),
            Math.floor((cssY-r.y)*c.height/r.height),1,1).data;
        }).find(pixel => pixel[3]===255);
      });
      const fg = lum(rgb(color));
      return [label, ...samples.map(bg => bg ? (Math.max(fg,lum(bg))+.05)/(Math.min(fg,lum(bg))+.05) : null)];
    });
  }, values);
  assert.equal(data.length,values.length,"缺少实际渲染的热力图标签");
  for (const [label,...ratios] of data) {
    assert(ratios.every(value => value!==null && value>=4.5),
      `热力图 ${label} 的字号下应与所在格子达到 4.5∶1；实测 ${ratios.map(v=>v?.toFixed(2)).join("/")}`);
  }
  return Math.min(...data.flatMap(([, ...r]) => r));
}

module.exports = {watchHeatmapLabels, checkHeatmapLabels};
