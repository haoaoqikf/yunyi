/** 合并一次全量运行的 JSON。证据目录可包含任意层级的分片。 */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const [root, output] = process.argv.slice(2);
if (!root || !output) throw Error("用法：node tests/desktop/support/pair-report.cjs <截图/JSON目录> <CSV输出>");
const groups = {statistical:120,mixed:90,engineering:21};
const modes = ["wide","narrow","preview"];
const found = new Map();
function walk(dir) {
  for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
    const file = path.join(dir,item.name);
    if (item.isDirectory() && !/^P\d{3}$/.test(item.name)) walk(file);
    if (!item.isFile() || !Object.hasOwn(groups,path.basename(item.name,".json"))) continue;
    if (!item.name.endsWith(".json")) continue;
    for (const entry of JSON.parse(fs.readFileSync(file,"utf8"))) {
      assert.match(entry.id,/^P\d{3}$/);
      assert(!found.has(entry.id),`重复验收：${entry.id}，请将本次运行和旧证据分开`);
      found.set(entry.id,{entry,path:path.relative(root,path.dirname(file))});
    }
  }
}
walk(root);
const rows = [...found.values()].sort((a,b)=>a.entry.id.localeCompare(b.entry.id));
const kinds = new Set(), pairs = new Set();
const labels = {statistical:"统计＋统计",mixed:"统计＋工程",engineering:"工程＋工程"};
const counts = {statistical:0,mixed:0,engineering:0};
const csv = value => '"' + String(value??"").replaceAll('"','""') + '"';
const series = [["编号","组合","图 A 类型","图 B 类型","图 A","图 B",
  "宽窗","宽窗排列","窄窗深色","窄窗排列","右侧分栏","分栏排列","检测详情"]];
for (const {entry} of rows) {
  assert.equal(entry.kinds.length,2);
  const key = [...entry.kinds].sort().join("/");
  assert(!pairs.has(key),`重复类型组合：${key}`);
  pairs.add(key);
  entry.kinds.forEach(k=>kinds.add(k));
  counts[entry.group]++;
  const status = name => entry[name]?.status==="pass"?"通过":entry[name]?.status==="fail"?"未通过":"未运行";
  const layout = name => ({stacked:"纵排","side-by-side":"并排"}[entry[name]?.measurement?.layout] || "");
  const errors = modes.map(mode=>entry[mode]?.error).filter(Boolean).join("；");
  series.push([entry.id,labels[entry.group],...entry.kinds,...entry.titles,status("wide"),layout("wide"),
    status("narrow"),layout("narrow"),status("preview"),layout("preview"),errors]);
}
fs.writeFileSync(output,"\uFEFF"+series.map(row=>row.map(csv).join(",")).join("\r\n")+"\r\n");
assert.equal(rows.length,231,"缺少逐对结果");
assert.equal(kinds.size,21,"缺少基础图形");
assert.equal(pairs.size,231,"缺少类型配对");
assert.deepEqual(counts,groups);
for (let i=1;i<=231;i++) assert(found.has(`P${String(i).padStart(3,"0")}`));
const summaries = Object.fromEntries(modes.map(mode=>[mode,rows.filter(({entry})=>entry[mode]?.status==="pass").length]));
console.log(JSON.stringify({pairs:rows.length,groups:counts,checks:summaries},null,2));
assert(modes.every(mode=>summaries[mode]===231),"存在尚未通过的配对");
