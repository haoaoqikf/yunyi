const options = figure => figure.getByRole("button",{name:/^(图表选项|图形选项)$/});
async function expandFigure(figure, keyboard = false) {
  const trigger = options(figure);
  const expand = figure.page().getByRole("menuitem",{name:/^展开(表格|图解|图表)$/});
  if (keyboard) {
    await trigger.press("Enter");
    await expand.press("Enter");
  } else {
    await trigger.click();
    await expand.click();
  }
}
module.exports = {expandFigure, options};
