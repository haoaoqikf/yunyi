import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";

// Compile the schema of this checkout, even when dependency installs are shared.
import schema from "../../packages/protocol/schemas/v1.json" with { type: "json" };
const moduleId = "virtual:yunyi-protocol";
export default defineConfig(({mode}) => ({
  // OpenUI's ESM entries use extensionless imports. Resolve them in Vite in
  // jsdom just as the desktop build does, rather than using bare Node ESM.
  test: { css: { include: [/(?:tokens|artifact)\.css(?:\?raw)?$/] }, setupFiles: ["./tests/browser-shims.ts"], server: { deps: { inline: [/@openuidev\/react-ui/] } } },
  build: { outDir: mode === "android" ? "dist-android" : "dist" },
  plugins: [
    {name:"yunyi-mobile-client", transformIndexHtml: () => mode === "android" ? [{tag:"meta",attrs:{name:"yunyi-client",content:"android"},injectTo:"head"}] : []},
    tailwindcss(),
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
          ) + `\nexport const composerLimits = ${JSON.stringify(schema.definitions.composerLimits.default)};`;
      },
    },
  ],
}));
