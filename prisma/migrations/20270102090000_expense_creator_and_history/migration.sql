-- Everyone on an expense can edit it: remember who added it, who added
-- each photo, and which expense an activity line is about.
--
-- Additive only: three nullable columns and one index. No amount, split
-- or balance is touched, and the previous release keeps working with
-- these columns in place, so this can be applied before the deploy.
-- Production application is REQUIRED before merge (Dec 16 lesson).

ALTER TABLE "Expense" ADD COLUMN "createdById" TEXT;
ALTER TABLE "Receipt" ADD COLUMN "uploadedById" TEXT;
ALTER TABLE "Activity" ADD COLUMN "expenseId" TEXT;

CREATE INDEX "Activity_expenseId_createdAt_idx" ON "Activity"("expenseId", "createdAt");

-- Until now only the payer could add a photo, so its storage is theirs.
UPDATE "Receipt" r
SET "uploadedById" = e."paidById"
FROM "Expense" e
WHERE r."expenseId" = e."id" AND r."uploadedById" IS NULL;

-- Lines that already name their expense in the JSON join its history.
-- Who added an old expense was never stored, so createdById stays null.
UPDATE "Activity"
SET "expenseId" = "data"->>'expenseId'
WHERE "expenseId" IS NULL AND jsonb_typeof("data") = 'object' AND "data"->>'expenseId' IS NOT NULL;
