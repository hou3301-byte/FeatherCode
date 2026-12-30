import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  publicDir: "public-mobile",
  server: {
    port: 1422,
    strictPort: true,
    host: "0.0.0.0",
  },
  build: {
    outDir: "dist-mobile",
    emptyOutDir: true,
    target: ["es2022", "safari16"],
    rollupOptions: {
      input: fileURLToPath(new URL("./mobile.html", import.meta.url)),
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom"],
          "markdown-vendor": [
            "react-markdown",
            "remark-gfm",
            "remark-math",
            "rehype-katex",
            "katex",
          ],
          "highlight-vendor": ["highlight.js/lib/core"],
        },
      },
    },
  },
});
