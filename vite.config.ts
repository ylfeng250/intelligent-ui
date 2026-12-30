import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  publicDir: "public",
  assetsInclude: ["**/appblock-sandbox.html"],
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: false,
  },
  server: {
    port: 5178,
  },
});
