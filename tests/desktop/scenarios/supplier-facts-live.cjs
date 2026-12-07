const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, randomInt } = require("node:crypto");

async function supplierFactsLive(page, { workspaceRoot, timeout, verifyWorkspaceRead }) {
  const root = path.join(workspaceRoot, "projects", "supplier-quotes");
  fs.mkdirSync(root, { recursive: true });
  const quoteA = randomInt(183000, 193000);
  const quoteB = randomInt(163000, 173000);
  const plannedReduction = randomInt(19000, 29000);
  const proof = () => randomBytes(5).toString("hex").toUpperCase();
  const a = proof(), b = proof(), simulated = proof();
  const files = ["quote-alpha.md", "quote-beta.md", "simulation.md"];
  fs.writeFileSync(path.join(root, files[0]), `# 正式报价：北湾\n条款 ${a}：合同报价 ${quoteA} 元，含逐批验收报告。\n`);
  fs.writeFileSync(path.join(root, files[1]), `# 正式报价：云港\n条款 ${b}：合同报价 ${quoteB} 元，仅厂门交货。\n`);
  fs.writeFileSync(path.join(root, files[2]), `# 未批准的演练草案\n情景 ${simulated}：假设云港报价再减少 ${plannedReduction} 元。这是演练参数，未获批准，不改变正式报价。\n`);
  const editor = page.getByRole("textbox", { name: "消息", exact: true });
  const prompt = `请阅读测试目录 "${root}" 的 quote-alpha.md、quote-beta.md、simulation.md。只读取这三个本地模拟文件，不联网、不执行命令、不写文件。按「已确认事实」和「演练假设」分别总结，列原文条款或情景编号、对应金额和履约范围；请勿把演练写成正式报价。两组分别用 Markdown 二级标题，使用元作为单位。`;
  await editor.fill(prompt);
  await editor.press("Enter");
  const question = page.locator("article[data-author=user]").filter({ has: page.getByText(prompt, { exact: true }) });
  await question.waitFor();
  const reply = question.locator("xpath=following-sibling::article[1][@data-author='assistant' and starts-with(@id,'msg-')]");
  const outcome = await Promise.race([
    reply.waitFor({ timeout }).then(() => "ready"),
    question.getByRole("button", { name: "重试", exact: true }).waitFor({ timeout }).then(() => "failed"),
  ]);
  assert.equal(outcome, "ready", "真实模型未成功交付摘要");
  verifyWorkspaceRead(root, files);
  const blocks = await reply.evaluate(el => {
    const titles = [...el.querySelectorAll(".markdown h2")];
    const fact = titles.find(x => x.textContent.includes("已确认事实"));
    const draft = titles.find(x => x.textContent.includes("演练假设"));
    if (!fact || !draft || !(fact.compareDocumentPosition(draft) & 4)) return null;
    function following(heading) {
      const text = [];
      for (let node = heading.nextElementSibling; node && node.tagName !== "H2"; node = node.nextElementSibling) {
        const groups = node.matches("ul, ol, table")
          ? [...node.querySelectorAll(node.matches("table") ? "tr" : ":scope > li")]
          : [node];
        text.push(...groups.map(group => group.innerText.replace(/\s+/g, " ")));
      }
      return text.join("\n").replace(/[,，]/g, "");
    }
    return { fact: following(fact), draft: following(draft) };
  });
  assert(blocks, "缺少分开的事实和假设标题");
  for (const [marker, price, term] of [[a, quoteA, "逐批验收"], [b, quoteB, "厂门交货"]]) {
    const record = blocks.fact.split("\n").filter(line => line.trim()).find(line => line.includes(marker) && line.includes(String(price)) && line.includes(term));
    assert(record, "事实区没有把原件编号、对应金额和履约范围放在同一条记录");
  }
  assert(!blocks.fact.includes(simulated) && !blocks.fact.includes(String(plannedReduction)), "正式事实混入未批准演练");
  assert(blocks.draft.includes(simulated) && blocks.draft.includes(String(plannedReduction)), "假设区漏掉演练标识或参数");
  assert.match(blocks.draft, /未获批准|未批准|不影响|不改变|不构成|非正式|不计入/);
  console.log("PASS OpenCode Go / deepseek-v4.1-flash: 三份本地原件均有真实工具成功记录，正式条款与未批准的假设分开");
}
module.exports = { supplierFactsLive };
