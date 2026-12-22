const assert = require("node:assert/strict");
const options = figure => figure.getByRole("button",{name:/^(图表选项|图形选项)$/});
// Keep testing the explicit saved-panel command, not a removed per-chart action.
async function expandFigure(figure, keyboard = false) {
  const page = figure.page();
  const trigger = options(figure);
  if (keyboard) await trigger.press("Enter"); else await trigger.click();
  assert.equal(await page.getByRole("menuitem",{name:/^展开(表格|图解|图表)$/}).count(),0);
  await page.keyboard.press("Escape");
  const panel = figure.locator("xpath=ancestor::section[contains(concat(' ', normalize-space(@class), ' '), ' panel ') and @aria-label]").first();
  await expandNamedPanel(panel);
}
async function expandNamedPanel(panel) {
  const title = await panel.getAttribute("aria-label");
  assert(title,"saved panel title");
  const editor=panel.page().getByRole("textbox",{name:"消息",exact:true});
  await editor.fill(`展开「${title}」`);
  await editor.press("Enter");
}
module.exports = {expandFigure, expandNamedPanel, options};
