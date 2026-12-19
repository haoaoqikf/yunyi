async function openDiscoveries(page) {
  const list = page.getByRole("region", {name:"发现列表",exact:true});
  if (!await list.isVisible()) {
    const toolbar = page.getByRole("button", {name:/^发现 \d+$/});
    const notice = page.getByRole("button", {name:/^查看 \d+ 条发现$/});
    await toolbar.or(notice).first().click();
    await list.waitFor();
  }
  return list;
}
module.exports = {openDiscoveries};
