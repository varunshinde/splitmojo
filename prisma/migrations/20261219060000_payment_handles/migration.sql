-- #217 free payment handoff: optional payment-app handles on User.
-- Additive nullable columns only; no existing row changes meaning.
-- Production application is REQUIRED before/at merge (Dec 16 lesson).
ALTER TABLE "User" ADD COLUMN "venmoHandle" TEXT;
ALTER TABLE "User" ADD COLUMN "cashAppHandle" TEXT;
ALTER TABLE "User" ADD COLUMN "paypalHandle" TEXT;
ALTER TABLE "User" ADD COLUMN "zelleHandle" TEXT;
