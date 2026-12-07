import { defineConfig, configDefaults } from "vitest/config";
import path from "path";

// Mirror the tsconfig "@/*" path alias so tests can import app modules.
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, ".") },
  },
  test: {
    // Playwright specs live in e2e/ and need a real browser plus the
    // production server; Vitest must not collect them.
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
});
