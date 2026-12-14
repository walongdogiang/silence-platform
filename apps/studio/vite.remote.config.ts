// The phone web app (T-015.2) → out/remote, served by the core on its remote port (packages/core/src/api/remote.ts).
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const repoRoot = resolve(__dirname, "../..");

// Records the source files this build read in out/remote/.inputs.json, so `scripts/build-if-changed.mjs`
// can skip the build on dev start when none changed. The leading dot keeps it off the phone: the core's
// `listWebFiles` (api/remote.ts) skips dot files.
function inputsManifest(): Plugin {
  return {
    name: "silence-inputs-manifest",
    writeBundle(options) {
      const files = new Set<string>();
      for (const id of this.getModuleIds()) {
        const file = id.split("?")[0]!;
        if (id.startsWith("\0") || !isAbsolute(file) || /[\\/]node_modules[\\/]/.test(file)) continue;
        files.add(relative(repoRoot, file).split(sep).join("/"));
      }
      writeFileSync(resolve(options.dir!, ".inputs.json"), JSON.stringify([...files].sort(), null, 1));
    },
  };
}

export default defineConfig({
  root: resolve(__dirname, "src/remote"),
  // Relative URLs: the same build works on 127.0.0.1 and behind `tailscale serve`.
  base: "./",
  plugins: [react(), inputsManifest()],
  publicDir: resolve(__dirname, "src/remote/public"),
  build: {
    outDir: resolve(__dirname, "out/remote"),
    emptyOutDir: true,
    // No inline data: scripts or fonts; images stay files.
    assetsInlineLimit: 0,
    rollupOptions: { input: resolve(__dirname, "src/remote/index.html") },
  },
});
