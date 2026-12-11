import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = realpathSync(fileURLToPath(new URL("../src/design-system/", import.meta.url)));
const vendor = /^(?:react(?:\/jsx-runtime)?|lucide-react|echarts\/(?:core|charts|components|features|renderers))$/;
// OpenUI is allowed only behind chart drawing and its theme adapter.
const openUI = /^@openuidev\/react-ui\/(?:ThemeProvider|Charts\/(?:Line|Area|Bar|Scatter|Pie)Chart|styles\/charts\.css)$/;
const primitives = /^(?:motion\/react|class-variance-authority|react-resizable-panels|@radix-ui\/react-(?:dropdown-menu|tooltip|popover|collapsible|dialog|slot|accordion|slider|switch|tabs))$/;
const files = readdirSync(root, { recursive: true }).map((file) => join(root, file));
const errors = [];
function check(file, dependency) {
  if (dependency.startsWith(".")) {
    const fromRoot = relative(root, resolve(dirname(file), dependency));
    if (fromRoot !== ".." && !fromRoot.startsWith(".." + sep) && !isAbsolute(fromRoot)) return;
  } else if (openUI.test(dependency) && (relative(root, file).startsWith("charts" + sep) || relative(root, file) === "OpenUITheme.tsx")) {
    return;
  } else if ((vendor.test(dependency) || primitives.test(dependency)) && extname(file) !== ".css") {
    return;
  }
  errors.push(relative(root, file) + " → " + dependency);
}
for (const file of files) {
  const ext = extname(file);
  if (![".ts", ".tsx", ".css"].includes(ext)) continue;
  const source = readFileSync(file, "utf8");
  const imports = ext === ".css"
    ? [...source.matchAll(/@import\s+["']([^"']+)["']/g)].map((match) => match[1])
    : ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName);
  imports.forEach((dependency) => check(file, dependency));
}
const sourceRoot = dirname(root);
for (const entry of readdirSync(sourceRoot, { recursive: true })) {
  if (entry.startsWith("design-system" + sep) || !/\.(?:ts|tsx)$/.test(entry)) continue;
  const source = readFileSync(join(sourceRoot, entry), "utf8");
  for (const {fileName} of ts.preProcessFile(source, true, true).importedFiles) {
    if (/^(?:@openuidev\/react-ui(?:\/|$)|@radix-ui\/|radix-ui$|react-resizable-panels$|class-variance-authority$)/.test(fileName))
      errors.push(entry + " → " + fileName + "；通用组件只能经设计系统");
  }
}
if (errors.length) throw new Error("设计系统只能依赖同层代码和界面基础库：\n" + errors.join("\n"));
console.log("设计系统依赖方向正确。");
