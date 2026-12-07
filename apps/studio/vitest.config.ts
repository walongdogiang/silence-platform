import { configDefaults, defineConfig } from "vitest/config";

// Unit tests only; e2e/ holds Playwright specs (`npm run test:e2e`, T-151).
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "e2e/**"] },
});
