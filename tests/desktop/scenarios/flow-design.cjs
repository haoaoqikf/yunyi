const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function flowDesign(page, { evidence = process.env.YUNYI_CHAT_LAYOUT_EVIDENCE, native = false } = {}) {
  page.setDefaultTimeout(12000);
  await page.getByRole("textbox", {name: "消息"}).fill("画一个流程图：从需求到成图");
  await page.getByRole("button", {name: "发送", exact: true}).click();
  await page.getByText("有足够信息再用图；不需要时就直接回答。", {exact: true}).waitFor();
  const figure = page.getByRole("figure", {name: "从需求到成图的流程"});
  const before = process.env.YUNYI_FLOW_BASELINE === "1";
  if (!before) await figure.locator('[data-flow-layout="elk"]').waitFor();
  else await figure.waitFor();
  assert.equal(await figure.locator("[data-diagram-node]").count(), 7);
  async function capture(name) {
    if (!evidence) return;
    fs.mkdirSync(evidence, {recursive: true});
    await figure.screenshot({path: path.join(evidence, name + ".png")});
  }
  await capture(before ? "flow-before" : "flow-after");
  if (before) return;
  assert.equal(await figure.locator("[data-diagram-edge]").count(), 7);
  const decisions = figure.locator(".flow-node[data-kind=decision]");
  assert(await decisions.count() > 0);
  assert.equal(await figure.locator(".flow-node .flow-node-icon").count(),7);
  await decisions.first().locator(".flow-node-icon svg").waitFor();
  const edgesMeetCards = await figure.evaluate(root => {
    const nodes = new Map([...root.querySelectorAll("[data-diagram-node]")].map(el => [el.dataset.diagramNode,el.getBoundingClientRect()]));
    return [...root.querySelectorAll("[data-diagram-edge]")].map(edge => {
      const [from,to] = edge.dataset.diagramEdge.split("/");
      const wire = edge.querySelector("path"), end = wire.getTotalLength();
      return [[from,0],[to,end]].every(([id,distance])=>{
        const rect = nodes.get(id);
        const p = wire.getPointAtLength(distance).matrixTransform(wire.getScreenCTM());
        return p.x >= rect.left-2 && p.x <= rect.right+2 && p.y >= rect.top-2 && p.y <= rect.bottom+2
          && Math.min(Math.abs(p.x-rect.left),Math.abs(p.x-rect.right),Math.abs(p.y-rect.top),Math.abs(p.y-rect.bottom)) <= 2;
      });
    });
  });
  assert(edgesMeetCards.every(Boolean),"连线必须贴到卡片边缘，不得悬空");
  assert.equal(await figure.locator("[data-diagram-edge].flow-link-return").getAttribute("data-diagram-edge"), "fill/data");
  assert.ok((await figure.locator('[data-diagram-node="deliver"]').boundingBox()).y >
            (await figure.locator('[data-diagram-node="needs"]').boundingBox()).y);
  const clipping = await figure.locator(".flow-node-label").evaluateAll(labels => labels.some(node => {
    const label = node.getBoundingClientRect(), card = node.closest(".flow-node").getBoundingClientRect();
    return label.left < card.left || label.right > card.right || label.top < card.top || label.bottom > card.bottom
      || node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1;
  }));
  assert(!clipping, "节点文字不可裁切");
  const collisions = await figure.evaluate(root => {
    const nodes = [...root.querySelectorAll("[data-diagram-node]")];
    return [...root.querySelectorAll("[data-diagram-edge]")].flatMap(edge => {
      const id = edge.getAttribute("data-diagram-edge");
      const path = edge.querySelector("path");
      const coordinates = path.getScreenCTM();
      return nodes.filter(node => {
        if (id.split("/").includes(node.dataset.diagramNode)) return false;
        const rect = node.getBoundingClientRect();
        for (let offset = 0; offset < path.getTotalLength(); offset += 3) {
          const point = path.getPointAtLength(offset).matrixTransform(coordinates);
          if (point.x > rect.left + 2 && point.x < rect.right - 2 &&
              point.y > rect.top + 2 && point.y < rect.bottom - 2) return true;
        }
        return false;
      }).map(node => id + ":" + node.dataset.diagramNode);
    });
  });
  assert.deepEqual(collisions, [], "排线不能穿过无关节点");

  await figure.getByText("需要用图说明趋势、比较、构成或流程吗？", {exact:true}).first().waitFor();
  await figure.locator("[aria-label=图形选项]").click();
  await figure.page().getByRole("menuitemcheckbox",{name:"查看文字结构"}).click();
  assert.match(await figure.locator(".diagram-transcript").innerText(), /补充数据或标记缺失 → 数据齐备吗/);
  await figure.locator("[aria-label=图形选项]").click();
  await figure.getByRole("button", {name:"展开图解"}).click();
  await page.locator(".resource-panel").locator('[data-flow-layout="elk"]').waitFor();
  await page.locator(".resource-panel").getByRole("button", {name:"收起", exact:true}).click();
  if (!native) await page.setViewportSize({width: 420, height: 790});
  await figure.locator('[data-flow-layout="elk"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), await page.evaluate(() => innerWidth));
  if (!native) await capture("flow-narrow");
  await page.evaluate(() => document.documentElement.dataset.appearance = "dark");
  assert.match(await page.locator("html").getAttribute("data-appearance"), /dark/);
  await capture("flow-dark");

  await page.reload();
  await figure.locator('[data-flow-layout="elk"]').waitFor();
  assert.equal(await figure.locator("[data-diagram-node]").count(), 7);
  console.log("PASS 正式视图：中文长标签、七节点分支回路、文字结构、展开、窄窗及重开");
}

module.exports = { flowDesign };
