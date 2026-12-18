const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {auditPair} = require("./pair-audit.cjs");
const {watchChartText, checkPeerXAxis} = require("./pair-axis-audit.cjs");
const {watchHeatmapLabels, checkHeatmapLabels} = require("./heatmap-label-audit.cjs");

const wide = {width:1440,height:1040};
const narrow = {width:390,height:845};
const expanded = {width:1100,height:900};
async function pairs(group, page, data) {
  page.setDefaultTimeout(9000);
  const batches = JSON.parse(fs.readFileSync(path.join(data,"pair-manifest.json"),"utf8"));
  const evidence = process.env.YUNYI_PAIR_EVIDENCE;
  const captureFailures = process.env.YUNYI_PAIR_CAPTURE_FAILURES === "1";
  const capturePreview = process.env.YUNYI_PAIR_CAPTURE_PREVIEW === "1";
  const results = [];
  if (group === "statistical" && batches.some(b => b.pairs.some(p => checkPeerXAxis.covers(p.id)))) await page.evaluate(watchChartText);
  if (group === "statistical" && batches.some(b => b.pairs.some(p => p.id === "P009"))) await page.evaluate(watchHeatmapLabels);
  if (process.env.YUNYI_PAIR_CROSSING_SANKEY === "1") {
    await page.evaluate(() => {
      const outlined = window.__yunyiOutlinedFlowCanvases = new WeakSet();
      const original = CanvasRenderingContext2D.prototype.stroke;
      CanvasRenderingContext2D.prototype.stroke = function (...args) {
        if (this.canvas.closest('figure[data-chart-kind="sankey"]') && this.fillStyle instanceof CanvasGradient
          && this.lineWidth >= 1.5 && this.globalAlpha >= .9) outlined.add(this.canvas);
        return original.apply(this, args);
      };
    });
  }
  await page.emulateMedia({reducedMotion:"reduce",colorScheme:"light"});
  await page.getByText("本地核心已连接",{exact:true}).waitFor();
  const editor = page.getByRole("textbox",{name:"消息",exact:true});
  const answers = page.locator("article[data-author=assistant][data-status=完成][id^='msg-']");
  async function viewport(size, mode) {
    await page.setViewportSize(size);
    await page.emulateMedia({reducedMotion:"reduce",colorScheme:mode});
    await page.waitForFunction(() => document.documentElement.clientWidth + 1 >= document.documentElement.scrollWidth);
  }
  async function snapshot(panel, item, mode) {
    if (!evidence) return;
    // 证据为实际视口；长图在开头与末尾另保存一张，保留应用滚动而非强行修改布局。
    const handle = await panel.elementHandle();
    const height = await handle.evaluate(el => el.getBoundingClientRect().height);
    const directory = path.join(evidence,group,item.id);
    fs.mkdirSync(directory,{recursive:true});
    for (const edge of height > (page.viewportSize().height - 170) ? ["start","end"] : ["start"]) {
      await handle.evaluate((el, block) => el.scrollIntoView({block,behavior:"instant"}),edge);
      // 截图完整保留视口；旁车坐标供人工联系表截取本组，避免误审相邻场景。
      const bounds = await handle.boundingBox();
      const file = path.join(directory,`${mode}-${edge}`);
      await page.screenshot({path:file+".jpg",type:"jpeg",quality:82,animations:"disabled"});
      fs.writeFileSync(file+".box.json",JSON.stringify({bounds,viewport:page.viewportSize()}));
    }
  }
  async function handles(panel, item, mode) {
    const figures = panel.getByRole("figure");
    await figures.nth(1).waitFor();
    assert.equal(await figures.count(),2);
    assert.deepEqual(await figures.evaluateAll(nodes =>
      nodes.map(el => el.dataset.chartKind || el.dataset.diagramKind)),item.kinds);
    assert.deepEqual(await figures.evaluateAll(nodes => nodes.map(el => el.getAttribute("aria-label"))),item.titles);
    return auditPair(panel,{narrow:mode==="narrow",compact:item.compact,
      expectedWidth:mode==="wide"?736:mode==="narrow"?390:expanded.width});
  }
  async function verifyDetail(panel, item) {
    const figures = panel.getByRole("figure");
    for (const kind of item.kinds.entries()) {
      const [i,name] = kind;
      const figure = figures.nth(i);
      const isDiagram = await figure.getAttribute("data-diagram-kind") !== null;
      const menu = figure.locator("button[aria-haspopup=menu]");
      await menu.scrollIntoViewIfNeeded();
      await menu.press("ArrowDown");
      const action = page.getByRole("menu").getByRole("menuitemcheckbox",{name:isDiagram?"查看文字结构":"查看数据",exact:true});
      assert(await action.isVisible(), `${name}：键盘无法展开图形操作`);
      // 菜单是浮层，使用真实方向键与 Enter 检验。
      await action.press("Enter");
      const detail = isDiagram ? figure.locator(".diagram-transcript") : figure.getByRole("table",{name:"图表数据"});
      await detail.waitFor();
      assert((await detail.innerText()).trim().length>6,`${name}：没有可读明细`);
      if (name === "sankey" && process.env.YUNYI_PAIR_CROSSING_SANKEY === "1") {
        const rows = await detail.locator("tbody tr").evaluateAll(records =>
          records.map(row => [...row.querySelectorAll("td")].map(cell => cell.textContent.trim())));
        assert.deepEqual(rows, [
          ["北区仓", "甲站", "31"], ["北区仓", "乙站", "13"],
          ["南区仓", "甲站", "19"], ["南区仓", "乙站", "29"],
        ], "即使流带交叉，原始起点、终点及流量也必须可查");
        const choose = detail.locator("tbody tr").nth(1).getByRole("button", { name: /选择.*13/ });
        await choose.press("Enter");
        await figure.getByText(/已选：北区仓.*乙站.*13/).waitFor();
        console.log("PASS 交叉桑基图的四路流量及键盘选中仍然准确");
      }
      await menu.scrollIntoViewIfNeeded();
      await menu.press("ArrowDown");
      await action.press("Enter");
      await detail.waitFor({state:"hidden"});
    }
  }
  async function attempt(row, mode, fn) {
    try { row[mode] = {status:"pass", measurement:await fn()}; }
    catch (error) {
      row[mode] = {status:"fail", error:String(error.message).slice(0,550)};
      console.error("FAIL",row.id,mode,row[mode].error);
    }
  }
  async function measure(panel, row, mode) {
    const capture = mode !== "preview" || capturePreview;
    try {
      const audit = await handles(panel,row,mode);
      if (row.kinds.includes("pie")) {
        for (const figure of await panel.locator('figure[data-chart-kind="pie"]').all()) {
          const wedges = figure.locator('.circular-plot svg path[fill]:not([fill="transparent"], [fill="none"])');
          await wedges.first().waitFor();
          const borders = await wedges.evaluateAll(paths => paths.map(path => {
            const style = getComputedStyle(path);
            return { fill: style.fill, stroke: style.stroke, width: parseFloat(style.strokeWidth) };
          }));
          assert.equal(borders.length, 3, "饼图保留三个有效扇区");
          assert(borders.every(({ fill, stroke, width }) => stroke !== "none" && fill !== stroke && width >= 1.5),
            "饼图扇区之间必须有可见轮廓，不能只靠颜色区分");
        }
      }
      if (process.env.YUNYI_PAIR_CROSSING_SANKEY === "1" && row.kinds.includes("sankey")) {
        const plot = panel.locator('figure[data-chart-kind="sankey"] .plot');
        await page.waitForFunction(element => [...element.querySelectorAll("canvas")]
          .some(canvas => window.__yunyiOutlinedFlowCanvases.has(canvas)), await plot.elementHandle(), {timeout: 2500});
      }
      if (row.id === "P009") audit.minHeatmapLabelContrast = await checkHeatmapLabels(panel);
      if (row.id === "P089") {
        // The treemap covers much more area than the neighboring pie. Keep its
        // large fills quiet without changing the geometry or series semantics.
        const separation = await panel.locator('figure[data-chart-kind="treemap"] canvas').first().evaluate(canvas => {
          const {width, height} = canvas;
          const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
          const sample = [];
          for (let y=10; y<height-10; y+=8) for (let x=10; x<width-10; x+=8) {
            const at = (y*width + x)*4;
            if (pixels[at+3] < 250) continue;
            const [r,g,b] = pixels.subarray(at,at+3);
            sample.push(Math.max(r,g,b)-Math.min(r,g,b));
          }
          sample.sort((a,b)=>a-b);
          return sample[Math.floor(sample.length*.9)] ?? null;
        });
        assert(Number.isFinite(separation) && separation >= 20 && separation <= 90,
          `并列饼图的矩形树需有区分、但不能成为高饱和底板；实际色差分量 p90=${separation}`);
        audit.treemapChannelSpreadP90 = separation;
      }
      for (const graph of await panel.locator('figure[data-chart-kind="relation"] canvas').all()) {
        const handle = await graph.elementHandle();
        // Inspect actual painted pixels in the middle of the graph, not the CSS token
        // or the node labels. Neutral directed strokes must survive in all three modes.
        await page.waitForFunction(canvas => {
          const {width, height} = canvas;
          if (!width || !height) return false;
          const pixels = canvas.getContext("2d").getImageData(Math.round(width * .28), Math.round(height * .28),
            Math.max(1, Math.round(width * .44)), Math.max(1, Math.round(height * .44))).data;
          let ink = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            const [r,g,b,a] = pixels.subarray(i, i + 4);
            if (a >= 185 && a <= 235 && r >= 95 && Math.max(r,g,b) - Math.min(r,g,b) <= 20) ink++;
          }
          return ink >= 12;
        }, handle, {timeout:3500});
        await handle.dispose();
      }
      for (const figure of await panel.locator('figure[data-diagram-kind="flow"]').all()) {
        await figure.scrollIntoViewIfNeeded();
        const feedback = figure.locator('[data-diagram-edge="fix/check"].flow-link-return .react-flow__edge-path');
        await feedback.waitFor({state:"attached"}).catch(async error => {
          const readback = await figure.evaluate(element => ({
            nodes:[...element.querySelectorAll("[data-diagram-node]")].map(node=>node.getAttribute("data-diagram-node")),
            edges:[...element.querySelectorAll("[data-diagram-edge]")].map(edge=>[edge.getAttribute("data-diagram-edge"),edge.getAttribute("class")]),
            layout: element.querySelector(".flow-viewport")?.outerHTML.slice(0,350),
          })).catch(()=>null);
          throw Error(`流程图回边未绘制：${JSON.stringify(readback)}；${error.message}`);
        });
        const returns = await figure.evaluate(element =>
          Array.from(element.querySelectorAll(".flow-link-return .react-flow__edge-path"), wire => {
          const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const pixel = color => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
          };
          const surface = wire.closest("figure");
          if (!surface) throw Error("流程线未进入绘图区");
          const layers = [];
          for (let el = wire.parentElement; el; el = el.parentElement) {
            const layer = pixel(getComputedStyle(el).backgroundColor);
            if (layer[3]) layers.unshift(layer);
            if (layer[3] === 255) break;
          }
          const over = (front, back, opacity = 1) =>
            back.map((v, n) => v + (front[n] - v) * front[3] / 255 * opacity);
          const back = layers.reduce((base, layer) => over(layer, base), [255,255,255]);
          const style = getComputedStyle(wire);
          const front = over(pixel(style.stroke), back, Number(style.opacity) * Number(style.strokeOpacity));
          const luminance = rgb => rgb.map(v => v / 255)
            .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [.2126,.7152,.0722][i], 0);
          const a = luminance(front), b = luminance(back);
          return { contrast: (Math.max(a,b)+.05)/(Math.min(a,b)+.05), dash: style.strokeDasharray, length: wire.getTotalLength() };
        }));
        assert(returns.length && returns.every(wire => wire.contrast >= 3 && wire.dash !== "none" && wire.length > 0),
          "流程图回线需清楚可辨，仍用虚线区别主路径：" + JSON.stringify(returns));
      }
      // Lifelines bind messages to their participants; they are not decorative gridlines.
      for (const figure of await panel.locator('figure[data-diagram-kind="sequence"]').all()) {
        const contrast = await figure.evaluate(el => {
          const guide = el.querySelector("line[stroke-dasharray]");
          if (!guide) return 0;
          const ctx = document.createElement("canvas").getContext("2d", {willReadFrequently:true});
          const pixel = color => {
            ctx.clearRect(0,0,1,1);
            ctx.fillStyle = color;
            ctx.fillRect(0,0,1,1);
            return [...ctx.getImageData(0,0,1,1).data];
          };
          const luminance = rgb => rgb.slice(0,3).map(n => {
            const s = n / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
          let background = [255,255,255,255];
          for (let at = el; at; at = at.parentElement) {
            const candidate = pixel(getComputedStyle(at).backgroundColor);
            if (candidate[3] === 255) { background = candidate; break; }
          }
          const a = luminance(pixel(getComputedStyle(guide).stroke));
          const b = luminance(background);
          return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
        });
        assert(contrast >= 3, `时序图参与者竖线对比度不足：${contrast.toFixed(2)}:1`);
      }
      if (mode === "wide") {
        if (checkPeerXAxis.covers(row.id)) audit.peerAxes = await checkPeerXAxis(panel, row.id);
        if (/^P11[35]$/.test(row.id)) {
          // Measure visible canvas gridlines, not just the equal height of the outer containers.
          const starts = await panel.locator("figure .plot canvas").evaluateAll(nodes => nodes.map(canvas => {
            const {width, height} = canvas;
            const top = canvas.getBoundingClientRect().top;
            const dpr = height / canvas.getBoundingClientRect().height;
            const pixels = canvas.getContext("2d").getImageData(0, 0, width, Math.min(height, Math.ceil(60 * dpr))).data;
            for (let y = 0; y < pixels.length / (width * 4); y++) {
              let occupied = 0;
              for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 18) occupied++;
              if (occupied > width * 0.55) return top + y / dpr;
            }
            return null;
          }));
          assert(starts.length === 2 && starts.every(value => value !== null), "未读到两张图的网格顶边");
          audit.gridTopDelta = Math.abs(starts[0] - starts[1]);
          assert(audit.gridTopDelta <= 2, `并排绘图区上沿错位 ${audit.gridTopDelta}px`);
        }
        await verifyDetail(panel,row);
      }
      if (capture) await snapshot(panel,row,mode);
      return audit;
    } catch (error) {
      if (capture && captureFailures && await panel.count()) {
        await snapshot(panel,row,mode).catch(() => {});
      }
      throw error;
    }
  }
  // 每次最多五块，保留自然的对话历史，不绕过生产渲染器或共享协议。
  for (const [number,batch] of batches.entries()) {
    await viewport(wide,"light");
    await editor.fill(`给出第 ${number + 1} 批图形对照，全部放在内置组合面板里。`);
    await editor.press("Enter");
    const reply = answers.filter({has:page.getByText(batch.headline,{exact:true})}).last();
    await reply.getByText(batch.headline,{exact:true}).waitFor();
    const rows = batch.pairs.map(item => ({...item}));
    const primary = item => reply.getByRole("region",{name:item.id,exact:true});
    for (const row of rows) await attempt(row,"wide",()=>measure(primary(row),row,"wide"));
    await viewport(narrow,"dark");
    for (const row of rows) await attempt(row,"narrow",()=>measure(primary(row),row,"narrow"));
    await viewport(expanded,"light");
    for (const row of rows) await attempt(row,"preview",async ()=>{
      const panel = primary(row);
      const trigger = panel.getByRole("button",{name:"展开",exact:true});
      // The label follows the responsive layout after the viewport is applied.
      await trigger.waitFor();
      assert.equal(await trigger.count(),1,"整组必须只有一个展开入口");
      // The first preview has not been mounted yet, but both charts are
      // already visible inline. Its initial visible frame must reuse them.
      const firstOpen = number === 0 && row === rows[0];
      if (firstOpen) {
        await panel.getByRole("figure").nth(1).waitFor();
        await trigger.evaluate((button, id) => {
          button.addEventListener("click", () => {
            window.__firstPairPreview = new Promise(resolve => {
              const deadline = performance.now() + 3500;
              const sample = () => {
                const preview = [...document.querySelectorAll("aside.resource-panel:not([hidden])")]
                  .find(aside => aside.getAttribute("aria-label") === id + " 面板");
                if (preview?.getClientRects().length) {
                  resolve({
                    figures:preview.querySelectorAll("figure").length,
                    loading:preview.querySelector(".resource-loading")?.textContent ?? null,
                  });
                } else if (performance.now() > deadline) {
                  resolve(null);
                } else requestAnimationFrame(sample);
              };
              requestAnimationFrame(sample);
            });
          }, {once:true});
        }, row.id);
      }
      await trigger.click();
      const aside = page.getByRole("complementary",{name:`${row.id} 面板`,exact:true});
      const close = aside.getByRole("button",{name:"收起",exact:true});
      try {
        await aside.waitFor();
        if (firstOpen) {
          const frame = await page.evaluate(() => window.__firstPairPreview);
          assert.deepEqual(frame,{figures:2,loading:null},"首次打开已绘制的图组不应闪过加载状态");
        }
        assert.equal(await panel.count(),0,"不重复渲染同一对图");
        return await measure(aside.getByRole("region",{name:row.id,exact:true}),row,"preview");
      } finally {
        if (await close.count()) await close.click();
        await trigger.waitFor();
        assert(await trigger.evaluate(el => el === document.activeElement),"关闭预览后未归还焦点");
      }
    });
    for (const row of rows) console.log(`${["wide","narrow","preview"].every(k => row[k]?.status==="pass")?"PASS":"REVIEW"} ${row.id} ${row.kinds.join("+")}`);
    results.push(...rows);
    if (evidence) fs.writeFileSync(path.join(evidence,group+".json"),JSON.stringify(results,null,2));
  }
  const failures = results.filter(row => ["wide","narrow","preview"].some(k=>row[k]?.status!=="pass"));
  assert.equal(failures.length,0,`${group}：${failures.length}/${results.length} 对有问题`);
}

module.exports = {pairs};
