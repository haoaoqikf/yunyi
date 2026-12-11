const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Same staged dialogue, registry, core and browser session as ceo-review.
exports.reviewDocuments = async function reviewDocuments(page, {
  calls, data, rpc, editor, ask, record, tasks, summary, morning, brief, restart, stageDocuments, switchAppearance, assertContrast,
}) {
  // Admit fixture originals through the existing resource registry, not as fabricated UI responses.
  const documents = stageDocuments();
  await page.reload();
  await summary.getByText(morning).waitFor();
  await ask("返回对话");
  const namedReply = text => page.locator('article[data-author="assistant"]').filter({ hasText: text });
  const docA = namedReply("北区现场质检记录已登记。").getByRole("button", { name: /批次质检\.pdf/ });
  const docB = namedReply("北区复核质检记录已登记。").getByRole("button", { name: /批次质检\.pdf/ });
  const pdf = page.getByRole("complementary", { name: "批次质检.pdf 资源面板", exact: true });
  const pdfClose = pdf.getByRole("button", { name: "关闭", exact: true });
  const pixels = (rgb) => page.waitForFunction(expected => {
    const canvas = document.querySelector('aside[aria-label="批次质检.pdf 资源面板"] canvas');
    if (!canvas || !canvas.width || !canvas.height) return false;
    const data = canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return data[3] === 255 && expected.every((val, i) => Math.abs(data[i] - val) < 10);
  }, rgb);
  await docA.click();
  await pdf.getByText("1 / 3", { exact: true }).waitFor();
  await pixels([255, 0, 0]);
  const nextPage = pdf.getByRole("button", { name: "下一页", exact: true });
  await nextPage.click();
  await nextPage.click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pixels([0, 255, 0]);
  record("manual-quality-page", "质检 PDF 第 3 页可读", "点击附件后实际翻页并核对第 3 页画布颜色；未验 CSV 到报告页的自动定位", "partial");
  await pdfClose.click();
  await docB.click();
  await pdf.getByText("1 / 3", { exact: true }).waitFor();
  await pixels([0, 0, 255]);
  const opened = calls.filter(call => call.method === "resource.get").map(call => call.params.id);
  assert(opened.includes(documents.quality_a) && opened.includes(documents.quality_b));
  assert.notEqual(documents.quality_a, documents.quality_b);
  record(23, "同名报告不串页或原件", "两个真实资源 ID；A 第 3 页为绿色、B 第 1 页为蓝色");
  await pdfClose.press("Escape");
  await pdf.waitFor({ state: "hidden" });
  await page.waitForFunction(el => document.activeElement === el, await docB.elementHandle());
  record(69, "键盘退出预览回到触发按钮", "Esc 关闭同名复核件，焦点回到打开它的原按钮");
  await docA.click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pixels([0, 255, 0]);
  record(24, "回到原文件保留第 3 页", "先打开同名复核件再回原件，原件实际显示第 3 页");
  const painted = await pdf.locator("canvas").elementHandle();
  await switchAppearance("dark");
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pixels([0, 255, 0]);
  assert(await painted.evaluate(canvas => canvas.isConnected), "更换外观不能重开 PDF");
  await pdfClose.press("Shift");
  await assertContrast(pdfClose, true);
  await assertContrast(pdf.getByText("3 / 3", { exact: true }));
  await switchAppearance("light");
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pixels([0, 255, 0]);
  await pdfClose.press("Shift");
  await assertContrast(pdfClose, true);
  await switchAppearance("system");
  await painted.dispose();
  await pdf.getByRole("button", { name: "全宽预览", exact: true }).click();
  assert(await editor.isVisible());
  await editor.fill("全宽阅读时也能写草稿");
  assert.equal(await editor.inputValue(), "全宽阅读时也能写草稿");
  record(25, "全宽预览仍能输入", "PDF 第 3 页全宽时可编辑，未发消息");
  await pdf.getByRole("button", { name: "恢复分栏", exact: true }).click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "全宽阅读时也能写草稿");
  record("pdf-split-draft", "恢复分栏保留阅读位置", "页码和草稿保留，未同时核对分析选中行", "partial");
  await editor.clear();
  await pdfClose.click();

  const contractRef = namedReply("现行条款 8：验收前提交带章报告。");
  const beforeContract = calls.length;
  const clauseTrigger = contractRef.getByRole("button", { name: /供应合同条款\.txt · 第 12 段/ });
  await clauseTrigger.focus();
  await clauseTrigger.press("Enter");
  const contractPane = page.getByRole("complementary", { name: "供应合同条款.txt 资源面板", exact: true });
  const citation = contractPane.locator(".resource-citation-target");
  await citation.getByText("条款 8：验收前提交带章报告。", { exact: true }).waitFor();
  assert.equal(await citation.getAttribute("aria-label"), "引用位置：第 12 段");
  assert.equal(await contractPane.getByText(/并网后补交验收文本/).count(), 0);
  assert(await citation.evaluate(el => {
    const position = el.getBoundingClientRect(), scroller = el.closest(".text-view");
    const view = scroller.getBoundingClientRect();
    return scroller.scrollTop > 0 && position.top >= view.top && position.top < view.bottom;
  }));
  await contractRef.getByRole("button", { name: /供应合同条款\.txt · 第 3 段/ }).click();
  await citation.getByText(/前置材料第 3 段/).waitFor();
  assert.equal(await citation.getAttribute("aria-label"), "引用位置：第 3 段");
  assert.equal(await contractRef.getByRole("button", { name: /第 99 段/ }).count(), 0);
  await contractRef.getByText("不存在的段落", { exact: true }).waitFor();
  const contractReads = calls.slice(beforeContract).filter(call => call.method === "resource.get" && call.params.id === documents.contract);
  assert(contractReads.length > 0 && contractReads.every(call => call.params.version === 2));
  await contractPane.getByRole("button", { name: "关闭", exact: true }).click();
  record(58, "点击引用精确定位文件版本和段落", "长 TXT 同一资源两版，键盘打开第 2 版后滚至并高亮第 12 段；同文件再跳第 3 段，无效段落只显示文本");

  const photo = page.getByRole("complementary", { name: "北区批次.png 资源面板", exact: true });
  await namedReply("北区批次照片已登记。").getByRole("img").click();
  await photo.getByRole("img").waitFor();
  const zoom = photo.getByRole("button", { name: "放大图片", exact: true });
  await zoom.click();
  await photo.getByRole("button", { name: "还原图片大小", exact: true }).waitFor();
  record(27, "批次照片可缩放", "打开真实登记的 PNG 后应用缩放，按钮状态随之变为还原");
  await photo.getByRole("button", { name: "关闭", exact: true }).click();

  await brief.click();
  const preview = page.getByRole("complementary", { name: "delivery-brief.html 资源面板" });
  await preview.frameLocator("iframe").getByRole("heading", { name: "今日交付摘要", exact: true }).waitFor();
  const flags = await preview.locator("iframe").getAttribute("sandbox");
  assert.match(flags, /allow-scripts/);
  assert.doesNotMatch(flags, /allow-same-origin|allow-top-navigation|allow-popups/);
  const originalUrl = page.url();
  let externalHits = 0;
  const block = route => { externalHits++; return route.abort(); };
  await page.context().route("https://never-navigate.test/**", block);
  try {
    await preview.frameLocator("iframe").getByRole("link", { name: "外部报告", exact: true }).click();
    await preview.frameLocator("iframe").getByRole("heading", { name: "今日交付摘要", exact: true }).waitFor();
    assert.equal(page.url(), originalUrl);
    assert.equal(page.context().pages().length, 1);
    assert.equal(externalHits, 0);
    record(28, "HTML 受限预览，外链不接管主界面", "实际点击受限 iframe 的外链，不生成请求或新窗口，应用 URL 不变");
  } finally {
    await page.context().unroute("https://never-navigate.test/**", block);
  }
  await preview.getByRole("button", { name: "关闭", exact: true }).click();
  await namedReply("北区归档文件（损坏输入）。").getByRole("button", { name: /北区损坏档案\.pdf/ }).click();
  const bad = page.getByRole("complementary", { name: "北区损坏档案.pdf 资源面板", exact: true });
  await bad.getByText(/PDF 当前无法解析/).waitFor();
  assert(await bad.getByRole("button", { name: "重试", exact: true }).isEnabled());
  await bad.getByRole("button", { name: "关闭", exact: true }).click();
  assert(await editor.isEnabled());
  record(29, "损坏附件有明确错误、重试和退出", "实际损坏文件进入 PDF 工作者；应用未卡住且输入仍可编辑");

  await ask("设定发现任务：核对 NOVAFLEET 北区交付复核手续");
  await page.getByText("已设定发现任务：核对 NOVAFLEET 北区交付复核手续。", { exact: true }).waitFor();
  await docA.click();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pdf.getByRole("button", { name: "全宽预览", exact: true }).click();
  fs.writeFileSync(path.join(data, "ceo-feed-next"), "");
  await restart();
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  await pixels([0, 255, 0]);
  await pdf.getByRole("button", { name: "恢复分栏", exact: true }).waitFor();
  record(105, "全宽 PDF 重启恢复同文件第 3 页", "真实核心重启及页面重载后，同一资源和画布页面自动恢复");
  const pendingHeadline = "NOVAFLEET 复核组发布手续更新";
  let newItem = false;
  for (let i = 0; i < 160; i++) {
    newItem = (await rpc("timeline")).discovery.items.some(item => item.title === pendingHeadline);
    if (newItem) break;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  assert(newItem, "new feed item must be present in authoritative snapshot");
  await pdf.getByText("3 / 3", { exact: true }).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByRole("complementary", { name: "发现", exact: true }).count(), 0);
  record(116, "新事件入库不抢全宽证据", "合成 RSS 产生独立新事件，PDF 保持第 3 页，无弹窗和左栏抢位");
  await page.evaluate(() => localStorage.setItem("yunyi.primary-document", JSON.stringify({
    id: "00000000-0000-0000-0000-000000000000", version: 1,
  })));
  await page.reload();
  await editor.waitFor();
  await pdf.waitFor({ state: "hidden" });
  assert(await editor.isEnabled());
  assert(!calls.some(call => call.method === "resource.get" && call.params.id === "00000000-0000-0000-0000-000000000000"));
  record(106, "失效原件引用不锁定界面", "伪造失效本地现场后重开，核心未读取无效 ID，输入可用");
  if (!await tasks.isVisible()) await ask("继续当前分析");
  await summary.getByText(morning).waitFor();
  return { docB, pdf, pdfClose, preview, documents };

};


exports.reviewStorageOriginal = async function reviewStorageOriginal(page, { ask, docs, calls, record }) {
  const count = calls.length;
  await ask("找一下历史里东湾储能的并网核准材料");
  const history = page.getByRole("region", { name: "历史记录", exact: true });
  const result = history.getByRole("region", { name: "匹配结果", exact: true });
  await result.getByRole("button", { name: /查看详情：登记东湾储能/ }).click();
  await history.getByText(/GRID-E-12/).waitFor();
  await history.getByRole("button", { name: "并网核准.pdf", exact: true }).click();
  const opened = page.getByRole("complementary", { name: "并网核准.pdf 资源面板", exact: true });
  await opened.getByText("1 / 3", { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const c = document.querySelector('aside[aria-label="并网核准.pdf 资源面板"] canvas');
    if (!c?.width || !c?.height) return false;
    const [r, g, b] = c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data;
    return r < 12 && g > 244 && b < 12;
  });
  assert(calls.slice(count).some(call => call.method === "resource.get" && call.params.id === docs.storage_grid));
  assert(!calls.slice(count).some(call => call.method === "resource.get" && call.params.id === docs.storage_decoy));
  await opened.getByRole("button", { name: "关闭", exact: true }).click();
  if (await history.isVisible()) await ask("返回对话");
  record("grid-history", "从项目关键词找到正确的并网原件", "两个文件同名、先用项目名查历史，实际资源 ID 和 PDF 首屏均为东湾；未验证从地图直接打开并网文件", "partial");
};

exports.reviewMapMaterials = async function reviewMapMaterials(page, { ask, docs, calls, rpc, tasks, summary, record }) {
  const data = "站点,纬度,经度,关联材料\n东湾,31.20,121.48,并网核准.pdf\n西湾,22.55,114.10,未随表提交.pdf\n";
  const csv = {name: "站点材料.csv", mimeType: "text/csv", buffer: Buffer.from(data)};
  const chooser = page.locator('input[type=file][accept*="csv"]');
  await chooser.setInputFiles([{name: "并网核准.pdf", mimeType: "application/pdf",
    buffer: Buffer.from(docs.grid_upload_base64, "base64")}, csv]);
  await page.getByRole("button", {name: "移除 并网核准.pdf", exact: true}).waitFor();
  await page.getByRole("button", {name: "移除 站点材料.csv", exact: true}).waitFor();
  await ask("把这个站点 CSV 和同批材料放进工作台。");
  await summary.getByText(/站点材料\.csv · 2 \/ 2 行/).waitFor();
  const old = (await rpc("timeline")).structuredAnalyses[0];
  const localRef = old.rows[0].evidence.find(item => item.resource.kind === "pdf").resource;
  assert.notEqual(localRef.id, docs.storage_grid);
  assert.notEqual(localRef.id, docs.storage_decoy);
  const map = tasks.getByRole("region", {name: "位置地图", exact: true});
  const east = map.getByRole("button", {name: /^东湾，纬度/});
  const west = map.getByRole("button", {name: /^西湾，纬度/});
  const linked = tasks.getByRole("button", {name: "打开关联材料：并网核准.pdf", exact: true});
  const from = calls.length;
  await east.focus();
  await east.press("Enter");
  await linked.focus();
  await linked.press("Enter");
  const opened = page.getByRole("complementary", {name: "并网核准.pdf 资源面板", exact: true});
  await opened.getByText("1 / 3", {exact: true}).waitFor();
  await page.waitForFunction(() => {
    const c = document.querySelector('aside[aria-label="并网核准.pdf 资源面板"] canvas');
    if (!c?.width || !c?.height) return false;
    const [r, g, b] = c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1).data;
    return r < 12 && g > 244 && b < 12;
  });
  const reads = calls.slice(from).filter(call => call.method === "resource.get");
  assert(reads.some(call => call.params.id === localRef.id && call.params.version === localRef.version));
  assert(!reads.some(call => [docs.storage_grid, docs.storage_decoy].includes(call.params.id)));
  await opened.getByRole("button", {name: "下一页", exact: true}).click();
  await opened.getByText("2 / 3", {exact: true}).waitFor();
  await opened.getByRole("button", {name: "全宽预览", exact: true}).click();
  const editor = page.getByRole("textbox", {name: "消息", exact: true});
  const originalDraft = "东湾并网材料待复核，暂不发送";
  await editor.fill(originalDraft);
  await opened.getByRole("button", {name: "恢复分栏", exact: true}).click();
  await opened.getByText("2 / 3", {exact: true}).waitFor();
  await east.waitFor();
  assert.equal(await east.getAttribute("aria-pressed"), "true");
  assert.equal(await editor.inputValue(), originalDraft);
  await editor.clear();
  record(26, "恢复分栏保留证据行、页码及草稿", "PDF 全宽展开后再恢复分栏，仍在第 2 页，地图的东湾行保持选中，未发送草稿保持不变");
  await opened.getByRole("button", {name: "关闭", exact: true}).click();
  await west.click();
  assert.equal(await linked.count(), 0);

  await chooser.setInputFiles(csv);
  await page.getByRole("button", {name: "移除 站点材料.csv", exact: true}).waitFor();
  await ask("更新CSV");
  await summary.getByText(/站点材料\.csv · 2 \/ 2 行/).waitFor();
  await page.waitForFunction(oldVersion => {
    const heading = document.querySelector(".structured-workspace > header p");
    return heading?.textContent === "第 " + (oldVersion + 1) + " 版";
  }, old.version);
  await east.click();
  assert.equal(await linked.count(), 0);
  const historical = (await rpc("structured.get", {id: old.id, version: old.version})).structuredAnalyses[0];
  assert.equal(historical.rows[0].evidence.find(item => item.resource.kind === "pdf").resource.id, localRef.id);
  record(34, "站点直达本版关联材料", "地图键盘打开同批 PDF 的准确 ID 和首屏，忽略历史中同名材料；换版未重新附文件时不继承关联，旧版仍可查");
  await reviewPdfEvidence(page, { ask, docs, calls, rpc, tasks, summary, record, chooser });

};

async function reviewPdfEvidence(page, { ask, docs, calls, rpc, tasks, summary, record, chooser }) {
  const cases = [
    { step: 22, title: "质检", body: "批次,关联材料,材料页码\nA-960,批次质检.pdf,3\n",
      doc: "批次质检.pdf", bytes: docs.quality_upload_base64, target: 3, rgb: [0,255,0], caption: "Batch A-960 - Quality inspection", expected: "CSV 批次直达质检 PDF 第 3 页" },
    { step: 53, title: "正式报价", body: "报价项,条款编号,material_file,material_page\n滨浦,Q-2026-B 条款 8,正式报价.pdf,2\n",
      doc: "正式报价.pdf", bytes: docs.supplier_upload_base64, target: 2, rgb: [0,0,255], caption: "Q-2026-B Clause 8 - Delivery terms", expected: "报价差异行直达正式文件条款页" }
  ];
  for (const entry of cases) {
    const filename = `${entry.title}依据.csv`;
    await chooser.setInputFiles([{name: entry.doc, mimeType: "application/pdf", buffer: Buffer.from(entry.bytes,"base64")},
      {name: filename, mimeType: "text/csv", buffer: Buffer.from(entry.body)}]);
    await page.getByRole("button", {name: "移除 " + entry.doc, exact: true}).waitFor();
    await ask(`打开 CSV 并核对同批附带的${entry.title}材料。`);
    await summary.getByText(new RegExp(filename.replace(/[.]/g, "[.]"))).waitFor();
    const source = (await rpc("timeline")).structuredAnalyses[0];
    const pointer = source.rows[0].evidence.find(item => item.resource.kind === "pdf");
    assert.equal(pointer.page, entry.target);
    await tasks.getByRole("table", {name: "分析结果", exact: true}).getByRole("button", {name: "核对", exact: true}).click();
    const side = page.getByRole("complementary", {name: "分析依据", exact: true});
    const link = side.locator("[data-slot=disclosure]").filter({hasText: `同批上传的关联材料 · 第 ${entry.target} 页`});
    await link.locator(".disclosure-trigger").click();
    const started = calls.length;
    await link.getByRole("button", {name: "打开对应原件", exact: true}).click();
    const opened = page.getByRole("complementary", {name: entry.doc + " 资源面板", exact: true});
    await opened.getByText(`${entry.target} / 3`, {exact: true}).waitFor();
    await page.waitForFunction(({doc,rgb}) => {
      const panel = [...document.querySelectorAll('aside[aria-label]')].find(el => el.getAttribute("aria-label") === doc + " 资源面板");
      const c = panel?.querySelector("canvas");
      if (!c?.width || !c?.height) return false;
      const pixel = c.getContext("2d").getImageData(c.width/2,c.height/2,1,1).data;
      return rgb.every((v,i) => Math.abs(v-pixel[i]) < 12);
    }, {doc:entry.doc,rgb:entry.rgb});
    assert(calls.slice(started).some(call => call.method === "resource.get" && call.params.id === pointer.resource.id));
    const original = await rpc("resource.get", {id:pointer.resource.id, version:pointer.resource.version});
    assert(Buffer.from(original.content_base64, "base64").includes(Buffer.from("(" + entry.caption + ") Tj")));

    await opened.getByRole("button", {name:"关闭",exact:true}).click();
    record(entry.step, entry.expected, `从实际 CSV 行打开本批文件并自动定位第 ${entry.target} 页，核对资源 ID 和实际页画布；不以手工翻页代替`);
  }
}
