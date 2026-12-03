const assert = require("node:assert/strict");
const path = require("node:path");

async function captureAppearance(page, out, name, anchor) {
  const original = await page.locator("html").getAttribute("data-appearance");
  const viewport = page.viewportSize() ?? await page.evaluate(() => ({
    width: innerWidth, height: innerHeight,
  }));
  const files = [];
  try {
    for (const [size, width, height] of [["wide", 1040, 760], ["narrow", 620, 500]]) {
      await page.setViewportSize({ width, height });
      for (const appearance of ["light", "dark"]) {
        if (anchor) await anchor.evaluate((element) => element.scrollIntoView({ block: "start" }));
        const overflowing = await page.evaluate(async (theme) => {
          document.documentElement.dataset.appearance = theme;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const regions = document.querySelectorAll(".thread, .panel-view, .panel, .surface-modal");
          const failures = [...regions]
            .filter((region) => region.scrollWidth > region.clientWidth + 1)
            .map((region) => `${region.className} ${region.scrollWidth}/${region.clientWidth}`);
          if (document.documentElement.scrollWidth > innerWidth) {
            failures.push(`html ${document.documentElement.scrollWidth}/${innerWidth}`);
          }
          return failures;
        }, appearance);
        assert.deepEqual(overflowing, [], `${name} 在 ${size}/${appearance} 出现横向溢出`);
        const file = path.join(out, `${name}-${size}-${appearance}.png`);
        await page.screenshot({ path: file });
        files.push(file);
      }
    }
  } finally {
    await page.setViewportSize(viewport);
    await page.evaluate((theme) => {
      if (theme === null) delete document.documentElement.dataset.appearance;
      else document.documentElement.dataset.appearance = theme;
    }, original);
  }
  return files;
}

module.exports = { captureAppearance };
