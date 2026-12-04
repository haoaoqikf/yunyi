const assert = require("node:assert/strict");

async function statistics(page) {
  await page.getByText("本地核心已连接", { exact: true }).waitFor();
  const input = page.getByRole("textbox", { name: "消息" });
  await input.fill("展示组合图、分布、热力图和构成，并让我查看实际数据。");
  await input.press("Enter");
  const reply = page.locator("article[id^='msg-'][data-author=assistant]").first();
  await reply.getByText("统计图如下。").waitFor();
  const figure = (name) => reply.getByRole("figure", { name, exact: true });
  async function table(name) {
    const parent = figure(name);
    await parent.locator("canvas").first().waitFor();
    const handle = await parent.locator("canvas").first().elementHandle();
    await page.waitForFunction((element) => {
      const context = element.getContext("2d");
      if (!context) return false;
      const pixels = context.getImageData(0, 0, element.width, element.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value !== 0);
    }, handle);
    await parent.getByText("数据", { exact: true }).click();
    return parent.getByRole("table");
  }
  const numeric = await table("不等间隔检测");
  await numeric.getByRole("columnheader", { name: "浓度（毫克）" }).waitFor();
  const missing = numeric.getByRole("row").nth(2);
  await missing.getByRole("cell", { name: "—" }).waitFor();
  assert.equal(await missing.getByRole("button").count(), 0, "缺失的观测点不能选成零");
  await numeric.getByRole("button", { name: /检查值 · 10 .*18/ }).click();
  await figure("不等间隔检测").getByText(/已选：检查值.*10.*18 毫克/).waitFor();

  const mixed = await table("预估与实测");
  await mixed.getByRole("columnheader", { name: "预估（吨）" }).waitFor();
  const zero = mixed.getByRole("row", { name: /乙日/ });
  await zero.getByRole("button", { name: /实测（吨） 0/ }).click();
  await zero.getByRole("cell", { name: "—" }).waitFor();

  const hist = await table("处理时长分布");
  assert.deepEqual(await hist.getByRole("row").evaluateAll((rows) =>
    rows.slice(1).map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))), [
    ["[0, 1)", "1"], ["[1, 2)", "2"], ["[2, 3)", "1"], ["[3, 4]", "3"],
  ], "样本只计数一次、仅末箱包含上界");

  const heat = await table("区域满意度");
  await heat.getByRole("columnheader", { name: "评分（分）" }).waitFor();
  await heat.getByRole("button", { name: /晚上 · 乙区.*9/ }).click();
  await figure("区域满意度").getByText(/已选：晚上 · 乙区 · 9 分/).waitFor();
  assert.equal(await figure("非法单元不展示").count(), 0, "核心不接受越界坐标");

  for (const name of ["配比构成", "比例圆环"]) {
    const data = await table(name);
    await data.getByRole("row", { name: /材料丙/ }).getByRole("cell", { name: "—" }).waitFor();
    await data.getByRole("button", { name: /材料甲.*3/ }).click();
    await figure(name).getByText(/已选：材料甲 · 3 吨/).waitFor();
  }
  assert.notEqual(
    await figure("配比构成").locator("canvas").first().evaluate((canvas) => canvas.toDataURL()),
    await figure("比例圆环").locator("canvas").first().evaluate((canvas) => canvas.toDataURL()),
    "饼图与环图的中心几何不同",
  );

  const box = await table("两处养护分布");
  await box.getByRole("columnheader", { name: "中位数（分钟）" }).waitFor();
  await box.getByRole("button", { name: /乙区 · 中位数（分钟） 4/ }).click();
  await figure("两处养护分布").getByText(/已选：乙区 · 中位数 4 分钟/).waitFor();

  console.log("PASS 真实核心统计面板：不等距折线、组合图、直方图精确计数、热力图缺失、饼/环与箱线图；数据和选择带单位");
}

module.exports = { statistics };
