import { defineConfig, env } from "prisma/config";
import { directDatabaseUrl } from "./lib/direct-database-url";

// Prisma CLI only (migrate deploy / db push): use the direct Neon host
// so the migration advisory lock is not held through the pooler
// (P1002 timeouts in CI). App runtime and tests read DATABASE_URL
// directly and stay pooled. See lib/direct-database-url.ts.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: directDatabaseUrl(env("DATABASE_URL")) },
});
