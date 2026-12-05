const fs = require("node:fs");
const path = require("node:path");

// Optional evidence for the business-scene register. The screenshot follows
// scenario assertions; it records an observed state, never visual approval.
async function businessShot(page, id, state) {
  const folder = process.env.YUNYI_BUSINESS_EVIDENCE;
  if (!folder) return;
  if (!/^[ARWTCS]\d\d$/.test(id) || !/^[a-z][a-z0-9-]+$/.test(state)) {
    throw new Error("Invalid business evidence key");
  }
  fs.mkdirSync(folder, { recursive: true });
  const name = id + "-" + state + ".png";
  await page.screenshot({
    path: path.join(folder, name),
    animations: "disabled",
    caret: "hide",
  });
  const observation = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    theme: document.documentElement.dataset.appearance ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    previewLayout: document.querySelector(".layout")?.dataset.previewLayout ?? null,
    dialogCount: document.querySelectorAll('[role="dialog"]').length,
  }));
  fs.appendFileSync(path.join(folder, "observations.jsonl"),
    JSON.stringify({ id, state, image: name, ...observation }) + "\n");
}

module.exports = { businessShot };
