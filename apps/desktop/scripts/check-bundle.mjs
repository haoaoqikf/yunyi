import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const mode = process.argv[2] ?? "production";
assert.ok(["production", "android"].includes(mode), "仅支持 production 或 android");
const { output } = await build({ mode, logLevel: "error", build: { write: false } });
const chunks = new Map(output.filter(item => item.type === "chunk").map(chunk => [chunk.fileName, chunk]));
const entries = [...chunks.values()].filter(chunk => chunk.isEntry);
assert.ok(entries.length, "没有找到应用入口");

// 只跟随静态引用。动态入口和独立 Worker 文件不计入空白会话启动量。
const startup = new Set(entries);
for (const chunk of startup) {
  for (const file of chunk.imports) {
    const dependency = chunks.get(file);
    if (dependency) startup.add(dependency);
  }
}

const bytes = chunk => Buffer.byteLength(chunk.code);
const largest = [...chunks.values()].sort((a, b) => bytes(b) - bytes(a))[0];
const raw = [...startup].reduce((sum, chunk) => sum + bytes(chunk), 0);
const gzip = [...startup].reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0);
console.log(`${mode} 首屏 JS ${raw} B，分块 gzip 合计 ${gzip} B，最大 JS 分块 ${largest.name} ${bytes(largest)} B`);
assert.ok(bytes(largest) <= 500_000, `${largest.fileName} 超过 500 kB`);

const deferred = /\/(?:src\/(?:reply\/MessageContent|ResourcePanel)\.tsx|node_modules\/(?:react-markdown|echarts|zrender|pdfjs-dist|elkjs|@xyflow)\/)/;
for (const chunk of startup) {
  for (const [id, mod] of Object.entries(chunk.modules)) {
    if (mod.renderedLength > 0) assert.doesNotMatch(id.replaceAll("\\", "/"), deferred,
      `${chunk.fileName} 提前加载了 ${id}`);
  }
}
