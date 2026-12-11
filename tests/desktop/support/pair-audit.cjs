/** Audit the rendered pair, rather than just the schema or the existence of title text. */
async function auditPair(panel, {narrow = false, compact = false, expectedWidth, figureCount = 2} = {}) {
  const result = await panel.evaluate(async (root, options) => {
    const read = () => {
      const EPSILON = 3; // Font metrics and fractional CSS pixels can overhang slightly.
      const boundary = root.getBoundingClientRect();
      const figures = [...root.querySelectorAll("figure")];
      const failures = [];
      const details = [];
      const polar = [];
      const visible = el => {
        const bounds = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return bounds.width > 0 && bounds.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      };
      const insideX = (a, b) => a.left >= b.left - EPSILON && a.right <= b.right + EPSILON;
      const insideY = (a, b) => a.top >= b.top - EPSILON && a.bottom <= b.bottom + EPSILON;
      const round = n => Math.round(n * 10) / 10;
      const clip = style => /^(?:hidden|clip|scroll|auto)$/u.test(style);
      function canvasHasInk(canvas) {
        // Downsample only pixels, not chart internals: tolerate a transparent or uniform background
        // while requiring actual nonuniform raster output from at least one renderer layer.
        const sample = document.createElement("canvas");
        sample.width = sample.height = 20;
        const context = sample.getContext("2d", {willReadFrequently:true});
        if (!context) return true;
        context.drawImage(canvas, 0, 0, 20, 20);
        const rgba = context.getImageData(0, 0, 20, 20).data;
        for (let i = 4; i < rgba.length; i += 4) {
          if (rgba[i] !== rgba[0] || rgba[i+1] !== rgba[1] || rgba[i+2] !== rgba[2] || rgba[i+3] !== rgba[3]) return true;
        }
        return false;
      }
      const fail = (context, why) => failures.push(context + ": " + why);
      const label = el => (el.textContent || "").trim().slice(0, 80);

      if (figures.length !== options.figureCount) fail("figure count", `expected ${options.figureCount} drawn figures, found ${figures.length}`);
      if (boundary.width < 1 || (options.expectedWidth && boundary.width > options.expectedWidth + EPSILON)) {
        fail("pair", "width " + round(boundary.width) + " outside expected reading width " + options.expectedWidth);
      }
      const documentWidth = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > documentWidth + 1) {
        fail("pair", "page has horizontal overflow (" + document.documentElement.scrollWidth + "/" + documentWidth + ")");
      }

      for (const [index, fig] of figures.entries()) {
        const kind = fig.dataset.chartKind || fig.dataset.diagramKind;
        const name = fig.getAttribute("aria-label");
        const context = [index + 1, kind || "unknown", name || "(untitled)"].join(" ");
        if (!kind) fail(context, "missing chart/diagram kind");
        if (!name?.trim()) fail(context, "missing accessible figure name");
        const rect = fig.getBoundingClientRect();
        if (!visible(fig) || !insideX(rect, boundary)) fail(context, "figure exceeds reading lane");
        const viewport = fig.querySelector(".diagram-viewport");
        const plot = fig.querySelector(".plot");
        const svg = fig.querySelector("svg[role=img], .plot svg");
        const surface = viewport || plot || svg;
        if (!surface || !visible(surface)) {
          fail(context, "plot or engineering viewport not painted");
        } else if (!insideX(surface.getBoundingClientRect(), rect)) {
          fail(context, "plot surface exceeds figure");
        }

        if (plot && !svg && ![...plot.querySelectorAll("canvas")].some(canvas => visible(canvas) && canvas.width > 0 && canvas.height > 0 && canvasHasInk(canvas))) {
          fail(context, "canvas renderer is empty");
        }
        if (svg && ![...svg.querySelectorAll("path[d], rect, line, circle, polygon, polyline")].some(shape => !shape.closest("defs,clipPath,mask"))) {
          fail(context, "SVG has no drawing primitives");
        }
        const scatter = kind === "scatter" ? fig.querySelector(".common-chart") : null;
        if (scatter) {
          const bounds = scatter.getBoundingClientRect();
          const dots = [...scatter.querySelectorAll(".openui-scatter-chart-dot")];
          if (!dots.length || dots.some(dot => {
            const mark = dot.getBoundingClientRect();
            const stroke = parseFloat(getComputedStyle(dot).strokeWidth) || 0;
            return mark.width < 1 || mark.x - stroke / 2 < bounds.left - .5 ||
              mark.right + stroke / 2 > bounds.right + .5;
          })) fail(context, "a scatter point is clipped at the edge of the plot");
        }
        if (kind === "pie" || kind === "ring") {
          const legend = fig.querySelector(".circular-legend button");
          const canvas = plot?.querySelector("canvas");
          const stage = fig.querySelector(".circular-plot") || plot;
          if (surface && stage && legend) {
            const frame = stage.getBoundingClientRect();
            let top, bottom;
            if (canvas) {
              const {width, height} = canvas;
              const ctx = canvas.getContext("2d");
              const rgba = ctx?.getImageData(0, 0, width, height).data;
              const bounds = canvas.getBoundingClientRect();
              const xs = [.50, .49, .51].map(f => Math.floor(width*f));
              for (let y = 0; rgba && y < height; y++) {
                if (!xs.some(x => rgba[(y*width + x)*4 + 3] > 180)) continue;
                top ??= bounds.top + y/height*bounds.height;
                bottom = bounds.top + (y+1)/height*bounds.height;
              }
            } else {
              const wedges = [...svg.querySelectorAll('path[fill]:not([fill="transparent"])')].map(el => el.getBoundingClientRect());
              top = Math.min(...wedges.map(r => r.top));
              bottom = Math.max(...wedges.map(r => r.bottom));
            }
            if (!(bottom > top)) fail(context, "circular drawing missing");
            else polar.push({
              center: (top+bottom)/2, diameter:bottom-top,
              legend:legend.getBoundingClientRect().top,
              relativeCenter:(top+bottom)/2-frame.top,
              legendInset:legend.getBoundingClientRect().top-frame.bottom,
            });
          }
        }
        if (viewport?.classList.contains("flow-viewport") && !viewport.querySelector("[data-diagram-node]")) {
          fail(context, "flow viewport has no visible nodes yet");
        }
        if (viewport && viewport.scrollWidth > viewport.clientWidth + EPSILON) {
          if (kind === "er" && fig.querySelectorAll("[data-diagram-node]").length === 2 &&
              fig.querySelectorAll("[data-diagram-edge]").length === 1 &&
              fig.querySelector('svg[viewBox]')?.viewBox.baseVal.width >= 250 && viewport.clientWidth >= 250) {
            fail(context, "two related entities should fit without sideways scrolling");
          }
          // 双图固定样本是三方无自环时序和一周以内的短甘特，不应靠横向卷动。
          if (viewport.clientWidth >= 330 && ["gantt","sequence"].includes(kind)) {
            fail(context, "small engineering sample should fit the available lane");
          }
          const style = getComputedStyle(viewport);
          const focusable = viewport.tabIndex >= 0;
          if (!/^(?:auto|scroll)$/u.test(style.overflowX) || !focusable) {
            fail(context, "wide diagram has no independent keyboard-scrollable viewport");
          }
          const content = viewport.querySelector("svg[role=img], .flow-canvas");
          const start = viewport.getBoundingClientRect().left - viewport.scrollLeft;
          if (content && content.getBoundingClientRect().left < start - EPSILON) {
            fail(context, "diagram starts before its reachable horizontal scroll range");
          }
        }

        const heading = fig.querySelector("figcaption h3, figcaption h4, h3, h4");
        if (heading && visible(heading)) {
          const headingRect = heading.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(heading);
          const tools = fig.querySelector("figcaption .figure-tools, figcaption button");
          const toolRect = tools && visible(tools) ? tools.getBoundingClientRect() : null;
          for (const line of text.getClientRects()) {
            if (!insideX(line, headingRect) || !insideX(line, rect) || !insideY(line, headingRect)) {
              fail(context, "heading text clipped: " + label(heading));
              break;
            }
            if (toolRect && Math.min(line.bottom,toolRect.bottom) > Math.max(line.top,toolRect.top)
              && Math.min(line.right,toolRect.right) - Math.max(line.left,toolRect.left) > EPSILON) {
              fail(context, "heading overlaps figure controls: " + label(heading));
              break;
            }
          }
        }

        // Read actual SVG/DOM text geometry when available. Canned canvas labels cannot be
        // path-inspected. Diagram content may intentionally extend within its local scrollbar.
        let auditedLabels = 0;
        for (const el of fig.querySelectorAll(
          "svg[role=img] text, .plot svg text, .circular-legend button span, .openui-chart-legend-item-label, .openui-chart-legend-item-percentage, " +
          ".chart-axis-label, .panel-chart-axis, [class*='cartesian-y-axis-label'], [class*='cartesian-x-axis-label'], .flow-node > span")) {
          if (!visible(el) || !label(el)) continue;
          auditedLabels++;
          const scrollDiagram = viewport?.contains(el);
          const svgAncestor = el.closest("svg");
          const flowCard = el.closest(".flow-node");
          const range = document.createRange();
          range.selectNodeContents(el);
          const readingRects = svgAncestor ? [el.getBoundingClientRect()] : [...range.getClientRects()];
          for (const readingRect of readingRects) {
            let cause = !scrollDiagram && !insideX(readingRect, rect) ? ["figure", rect] : null;
            if (!cause && svgAncestor) {
              const surfaceRect = svgAncestor.getBoundingClientRect();
              const style = getComputedStyle(svgAncestor);
              if ((clip(style.overflowX) && !insideX(readingRect, surfaceRect))
                || (clip(style.overflowY) && !insideY(readingRect, surfaceRect))) cause = ["svg", surfaceRect];
            } else if (!cause && flowCard) {
              const flowBounds = flowCard.getBoundingClientRect();
              if (!insideX(readingRect, flowBounds) || !insideY(readingRect, flowBounds)) cause = ["flow-node", flowBounds];
            }
            let ancestor = el;
            while (!cause && ancestor && ancestor !== fig && ancestor !== viewport) {
              if (ancestor instanceof HTMLElement && ancestor.clientWidth > 0 && ancestor.clientHeight > 0) {
                const style = getComputedStyle(ancestor);
                const r = ancestor.getBoundingClientRect();
                if ((clip(style.overflowX) && !insideX(readingRect,r)) || (clip(style.overflowY) && !insideY(readingRect,r))) {
                  cause = [ancestor.getAttribute("class") || ancestor.tagName, r];
                }
              }
              ancestor = ancestor.parentElement;
            }
            if (cause) {
              const [owner, edge] = cause;
              const offsets = [readingRect.left-edge.left, edge.right-readingRect.right,
                readingRect.top-edge.top, edge.bottom-readingRect.bottom].map(round);
              const klass = el.getAttribute("class") || el.tagName;
              fail(context, "label clipped: " + JSON.stringify(label(el)) + " (" + klass + " vs " + owner +
                "; insets L/R/T/B " + offsets.join("/") + ")");
              break;
            }
          }
        }
        details.push({kind, name, width:round(rect.width), height:round(rect.height), auditedLabels,
          renderer:viewport ? "diagram" : svg ? "svg" : plot ? "canvas" : "unknown",
          localScroll:Boolean(viewport && viewport.scrollWidth > viewport.clientWidth + EPSILON)});
      }

      let layout = "unavailable";
      if (figures.length === 2) {
        const [first, second] = figures.map(el => el.getBoundingClientRect());
        const across = second.left >= first.right + EPSILON && Math.abs(second.top - first.top) <= EPSILON;
        const stacked = second.top >= first.bottom + EPSILON && Math.abs(second.left - first.left) <= EPSILON;
        layout = across ? "side-by-side" : stacked ? "stacked" : "overlapping";
        if (polar.length === 2) {
          const [a,b] = polar;
          // For a stacked pair compare its internal spacing, not absolute screen coordinates.
          const keys = across ? ["center", "diameter", "legend"] : ["relativeCenter", "diameter", "legendInset"];
          for (const key of keys) if (Math.abs(a[key]-b[key]) > 4) {
            fail("pair", `circular ${key} differs by ${round(Math.abs(a[key]-b[key]))}px`);
          }
        }
        if (!across && !stacked) fail("pair", "figures overlap or lose reading order");
        if ((options.narrow || options.compact) && !stacked) fail("pair", "dense or narrow figures must reflow as separate rows");
        const styles = getComputedStyle(root);
        const visualWidth = Number.parseFloat(styles.getPropertyValue("--panel-visual-min")) || 304;
        const gap = Number.parseFloat(getComputedStyle(figures[0].parentElement).columnGap) || 16;
        if (!options.narrow && !options.compact && boundary.width >= (visualWidth * 2 + gap + 1)) {
          if (!across) fail("pair", "two ordinary figures should fit side-by-side");
          if (across && Math.abs(first.width - second.width) > EPSILON) fail("pair", "comparison cells should have equal width");
        }
      }
      return {width:round(boundary.width), layout, figures:details, polar, failures};
    };

    // Lazy chart mount and ResizeObserver settle independently after viewport changes.
    let attempt;
    for (let frame = 0; frame < 12; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      attempt = read();
      if (!attempt.failures.length) return attempt;
    }
    return attempt;
  }, {narrow, compact, expectedWidth, figureCount});
  if (result.failures.length) {
    throw new Error(`图形配对布局验收失败 [${narrow ? "窄窗" : "宽窗"}] ${result.failures.join("; ")}. ${JSON.stringify({width:result.width, layout:result.layout, figures:result.figures})}`);
  }
  return result;
}

module.exports = {auditPair};
