import { defineConfig } from "vite";

// base "./" supaya hasil build bisa ditaruh di hosting mana saja (termasuk subfolder).
export default defineConfig({
  base: "./",
  build: { outDir: "dist", target: "es2020" },
  server: { host: "0.0.0.0", port: 5173 },
  preview: { host: "0.0.0.0", port: 4173 },
});
