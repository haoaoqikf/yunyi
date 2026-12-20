const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const almost = (a, b) => Math.abs(a - b) <= 2;

function measurements({ region, scene, detail }) {
  const box = (el) => {
    const { x, y, right, bottom, width, height } = el.getBoundingClientRect();
    return { x, y, right, bottom, width, height };
  };
  const placements = Array.from(scene.children).flatMap(el => {
    const item = el.getAttribute("data-chart-slot") ?? (el.hasAttribute("data-composition-reading") ? "$reading" : null);
    return item ? [[item, box(el)]] : [];
  });
  const plots = [...scene.querySelectorAll(":scope > [data-chart-slot] .plot svg")].map(el =>
    [el.closest("[data-chart-slot]").getAttribute("data-chart-slot"), box(el)]);
  return {
    placements: Object.fromEntries(placements), plots: Object.fromEntries(plots),
    hero: box(scene),
    detail: box(detail),
    overflow: Math.max(region.scrollWidth - region.clientWidth, document.documentElement.scrollWidth - innerWidth),
  };
}

async function spatialComposition(page) {
  const evidence = process.env.YUNYI_VISUAL_EVIDENCE;
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const result = page.getByRole("region", { name: "当前回答", exact: true });
  const figures = ["营收", "净利润", "现金流"];

  async function submit(name) {
    await editor.fill(`二维空间合成${name}验证：比较三项样例数据，不联网。`);
    await editor.press("Enter");
    const detail = result.getByRole("heading", { name: `${name}方案完整解读`, exact: true });
    await detail.waitFor();
    const answer = result.locator("article").filter({ has: page.getByRole("heading", { name: `${name}方案完整解读`, exact: true }) });
    const charts = Object.fromEntries(figures.map(title =>
      [title, answer.getByRole("figure", { name: title, exact: true })]));
    for (const chart of Object.values(charts)) await chart.locator(".plot svg").waitFor();
    return { answer, charts, detail };
  }

  async function shot(name, answer) {
    if (!evidence) return;
    fs.mkdirSync(evidence, { recursive: true });
    await answer.evaluate(el => el.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: path.join(evidence, `composition-${name}.png`), animations: "disabled" });
  }

  for (const name of ["左", "右"]) {
    await page.setViewportSize({ width: 1600, height: 900 });
    const { answer, charts, detail } = await submit(name);
    const canvas = answer.locator(".reply-section-figures[data-figure-layout=composition]");
    await canvas.waitFor();
    assert.equal(await canvas.locator(":scope > [data-chart-slot]").count(), 3);
    const reading = canvas.locator(":scope > [data-composition-reading]");
    await reading.getByText(`${name}方案：三项样例指标连续增长`, { exact: true }).waitFor();
    await reading.getByText("比较规模、盈利和回款。", { exact: true }).waitFor();
    const nodes = { region: await result.elementHandle(), scene: await canvas.elementHandle(), detail: await detail.elementHandle() };
    const read = () => page.evaluate(measurements, nodes);
    const atWidth = async (width, height) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const m = await read();
      assert(m.overflow <= 1, `${name}方案于 ${width}px 横向溢出 ${m.overflow}px`);
      assert(m.detail.y >= m.hero.bottom - 2, "完整正文保持在主视觉之后");
      for (const title of figures) {
        const slot = m.placements[title], plot = m.plots[title];
        assert(plot?.width > 0 && plot.height > 0 && plot.x >= slot.x - 2 && plot.right <= slot.right + 2 &&
          plot.y >= slot.y - 2 && plot.bottom <= slot.bottom + 2,
        `${title} 实际 SVG 必须在对应网格区域内：${JSON.stringify({slot, plot})}`);
      }
      return m;
    };
    const { placements: positions, plots } = await atWidth(1600, 900);
    const titles = name === "左" ? ["净利润", "现金流", "营收"] : ["营收", "净利润", "现金流"];
    const [wide, peer, lower] = titles.map(title => positions[title]);
    const readout = positions.$reading;
    assert(wide.width > 1.5 * readout.width && wide.height > 1.25 * readout.height, JSON.stringify(positions));
    assert(readout.y >= wide.y - 2 && almost(readout.x, peer.x), JSON.stringify(positions));
    assert(readout.bottom <= peer.y + 2 && peer.bottom > wide.y + wide.height / 2, JSON.stringify(positions));
    assert(lower.y >= Math.max(wide.bottom, peer.bottom) - 2, JSON.stringify(positions));
    assert(name === "左" ? wide.right <= readout.x + 2 : readout.right <= wide.x + 2, JSON.stringify(positions));
    const [widePlot, peerPlot, lowerPlot] = titles.map(title => plots[title]);
    assert(name === "左" ? widePlot.right <= peerPlot.x + 2 : peerPlot.right <= widePlot.x + 2, "实际 SVG 位于模型选择的两侧");
    assert(Math.max(widePlot.bottom, peerPlot.bottom) <= lowerPlot.y + 2, "实际 SVG 高度顺序符合模型指定的网格行");
    await shot(name === "左" ? "left-wide" : "right-wide", answer);
    const menu = charts.营收.getByRole("button", { name: "图表选项", exact: true });
    await menu.press("Enter");
    await page.getByRole("menuitemcheckbox", { name: "查看数据", exact: true }).press("Enter");
    const data = charts.营收.getByRole("table", { name: "图表数据" }).getByText("75", { exact: true }).first();
    await data.waitFor();
    const original = await charts.营收.elementHandle();
    const { placements: medium } = await atWidth(1024, 640);
    assert(figures.every(title => medium[title].width >= 220), "1024px 下每张图仍有可读宽度");
    const { placements: narrow } = await atWidth(445, 475);
    const readingNarrow = narrow.$reading;
    const stacked = Object.entries(narrow).filter(([id]) => id !== "$reading").map(([, b]) => b).sort((a,b) => a.y - b.y);
    assert(readingNarrow.bottom <= stacked[0].y + 2, "窄窗先呈现文字导读");
    assert(stacked.every((b,i) => almost(b.x, stacked[0].x) && (i === 0 || stacked[i-1].bottom <= b.y + 2)), JSON.stringify(narrow));
    await data.waitFor();
    assert(await charts.营收.evaluate((el, previous) => el === previous && previous.isConnected, original), "断点切换保持图表实例");
    await shot(name === "左" ? "left-narrow" : "right-narrow", answer);
    const { placements: before, hero: originalHero } = await atWidth(1600, 900);
    await data.waitFor();
    if (name === "左") {
      const cash = canvas.locator(':scope > [data-chart-slot="现金流"]');
      await editor.fill("放大现金流");
      await editor.press("Enter");
      await canvas.locator(':scope > [data-chart-slot="现金流"][data-figure-width="wide"]').waitFor();
      const { placements: enlarged, hero: enlargedHero } = await atWidth(1600, 900);
      assert.equal(await canvas.locator(":scope > [data-chart-slot]").count(), 3);
      assert(await cash.isVisible());
      assert(almost(enlarged.现金流.x, enlargedHero.x) && almost(enlarged.现金流.right, enlargedHero.right)
        && almost(enlarged.现金流.y, enlargedHero.y), "放大后现金流独占首行");
      assert(Object.entries(enlarged).every(([id,b]) => id === "现金流" || b.y >= enlarged.现金流.bottom - 2), "其余模块移到首行之后");
      await data.waitFor();
      assert(await charts.营收.evaluate((el, previous) => el === previous && previous.isConnected, original), "放大其他图时保持原图实例和数据表");
      await editor.fill("恢复图表布局");
      await editor.press("Enter");
      await canvas.locator(':scope > [data-chart-slot="现金流"][data-figure-width="wide"]').waitFor({state:"detached"});
      const { placements: restored, hero: restoredHero } = await atWidth(1600, 900);
      for (const id of figures) {
        assert(almost(restored[id].x, before[id].x)
          && almost(restored[id].y - restoredHero.y, before[id].y - originalHero.y)
          && almost(restored[id].width, before[id].width), `${id} 恢复模型原始位置`);
      }
      await data.waitFor();
      console.log("PASS 二维空间：放大现金流独占首行，恢复布局后明细仍打开");
    }
    for (const handle of [...Object.values(nodes), original]) await handle.dispose();
    console.log(`PASS 二维空间：${name}主图、阅读块、窄窗顺排、明细持续展开`);
  }

  const { charts, detail } = await submit("冲突");
  const boxes = await Promise.all(Object.values(charts).map(chart => chart.boundingBox()));
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i+1)) {
      assert(a.x + a.width <= b.x + 2 || b.x + b.width <= a.x + 2 ||
        a.y + a.height <= b.y + 2 || b.y + b.height <= a.y + 2, "非法位置不能让图表互相重叠");
    }
  }
  await detail.waitFor();
  console.log("PASS 冲突坐标安全降级，保留图表和正文");
}

module.exports = { spatialComposition };
