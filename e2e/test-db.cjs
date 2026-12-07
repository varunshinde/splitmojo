// Shared database guard for the Playwright smoke suite.
//
// The suite may ONLY run against the dedicated test database
// (splitmojo_test) — never production. Resolution order:
//   1. E2E_DATABASE_URL (CI / explicit override)
//   2. <repo>/../.test-db-url — developer file kept next to the repo
//   3. DATABASE_URL already in the environment
// Whatever wins, the URL must contain "splitmojo_test" or we refuse to
// start. This mirrors the guard in the Vitest test-DB runner.
const fs = require("fs");
const path = require("path");

function resolveTestDatabaseUrl(repoRoot) {
  let url = process.env.E2E_DATABASE_URL || "";
  if (!url) {
    const sibling = path.resolve(repoRoot, "..", ".test-db-url");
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

// Environment for the app server under test: .env.local provides the
// app secrets, but both database URLs are forced to the guarded test
// database so the server can never touch production data.
function buildServerEnv(repoRoot) {
  const env = { ...process.env };
  const envFile = path.join(repoRoot, ".env.local");
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  const testUrl = resolveTestDatabaseUrl(repoRoot);
  env.DATABASE_URL = testUrl;
  env.DATABASE_URL_UNPOOLED = testUrl;
  return env;
}

module.exports = { resolveTestDatabaseUrl, buildServerEnv };
