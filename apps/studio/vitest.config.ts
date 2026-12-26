import { configDefaults, defineConfig } from "vitest/config";

// Unit tests only; e2e/ holds Playwright specs (`pnpm test:e2e`, T-151).
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "e2e/**"],
    // Node loads the built core itself, as Studio does. Vite would transform its 140 files again: 4 times slower (T-358).
    server: { deps: { external: [/\/packages\/core\/dist\//] } },
  },
});
