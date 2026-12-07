import { defineConfig } from "@playwright/test";
import fs from "fs";
import path from "path";

// The smoke suite runs against the dedicated test database ONLY
// (splitmojo_test) — never production. This is the same guard as
// e2e/test-db.cjs, kept inline so this config has no local imports:
// resolve E2E_DATABASE_URL, else the developer .test-db-url file next
// to the repo, else DATABASE_URL — and refuse anything that is not the
// test database. The resolved URL is exported so the test process
// (which seeds users and sessions through the app's own Prisma
// client) talks to the same database as the server under test.
function resolveTestDatabaseUrl(): string {
  let url = process.env.E2E_DATABASE_URL || "";
  if (!url) {
    const sibling = path.resolve(__dirname, "..", ".test-db-url");
    if (fs.existsSync(sibling)) {
      const line = fs
        .readFileSync(sibling, "utf8")
        .split("\n")
        .find((l) => l.startsWith("DATABASE_URL="));
      if (line) url = line.slice("DATABASE_URL=".length).trim();
    }
  }
  if (!url) url = process.env.DATABASE_URL || "";
  if (!url.includes("splitmojo_test")) {
    throw new Error(
      "REFUSING: e2e database URL does not point at splitmojo_test"
    );
  }
  return url;
}
process.env.DATABASE_URL = resolveTestDatabaseUrl();

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // One shared test database: never run specs in parallel.
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
  },
  webServer: {
    // Builds the app, then serves it on port 3100 against the test DB.
    command: "node e2e/run-server.cjs",
    url: "http://127.0.0.1:3100",
    timeout: 300_000,
    reuseExistingServer: false,
  },
});
