import { defineConfig } from "vite";
import { createRequire } from "node:module";
import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";

const require = createRequire(import.meta.url);
const schema = require("@yunyi/protocol/schema");
const moduleId = "virtual:yunyi-protocol";
export default defineConfig({
  plugins: [
    {
      name: "yunyi-protocol",
      resolveId(id) {
        if (id === moduleId) return "\0" + moduleId;
      },
      load(id) {
        if (id !== "\0" + moduleId) return;
        // 构建时编译 Schema，让 WebView 在严格的脚本策略下运行。
        const ajv = new Ajv({ code: { source: true, esm: true } });
        const code = standalone(ajv, ajv.compile(schema));
        return code
          .replaceAll(
            'require("ajv/dist/runtime/ucs2length").default',
            "unicodeLength",
          )
          .replace(
            '"use strict";',
            'import unicodeLength from "ajv/dist/runtime/ucs2length.js";',
          );
      },
    },
  ],
});
