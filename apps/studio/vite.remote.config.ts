// The phone web app (T-015.2) → out/remote, served by the core on its remote port (packages/core/src/api/remote.ts).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname, "src/remote"),
  // Relative URLs: the same build works on 127.0.0.1 and behind `tailscale serve`.
  base: "./",
  plugins: [react()],
  publicDir: resolve(__dirname, "src/remote/public"),
  build: {
    outDir: resolve(__dirname, "out/remote"),
    emptyOutDir: true,
    // No inline data: scripts or fonts; images stay files.
    assetsInlineLimit: 0,
    rollupOptions: { input: resolve(__dirname, "src/remote/index.html") },
  },
});
