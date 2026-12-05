import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repository = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig({
  base: "./",
  resolve: { dedupe: ["react", "react-dom", "zod", "@openuidev/react-lang", "@openuidev/react-headless"] },
  server: { fs: { allow: [repository] } },
});
