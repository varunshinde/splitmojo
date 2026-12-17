import { PrismaClient } from "./generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaNeon } from "@prisma/adapter-neon";
// Prisma 7: no binary query engine — a driver adapter talks to Postgres.
// Neon hosts (serverless/Vercel) use the Neon adapter over HTTPS/WebSocket;
// anything else (local Docker Postgres) uses the plain pg adapter.
const connectionString = process.env.DATABASE_URL;
const isNeon = !!connectionString && connectionString.includes("neon.tech");
// Pool size (#157): the pg/Neon default max is 10, but a hot page fires
// ~6 queries in parallel, so a handful of concurrent renders on one
// Fluid instance already queue behind the pool. 20 client connections
// per instance is safe against the pooled (PgBouncer) Neon endpoint,
// which multiplexes onto far fewer server connections; keep
// DATABASE_URL on the -pooler host in production.
const adapter = isNeon
  ? new PrismaNeon({ connectionString, max: 20 })
  : new PrismaPg({ connectionString, max: 20 });
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ adapter });
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
