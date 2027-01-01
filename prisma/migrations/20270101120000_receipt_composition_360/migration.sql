-- Receipt bill composition, tip flow, always-visible split modes (#360).
--
-- Additive only: new columns with defaults, one new table, new indexes.
-- No existing column is dropped or retyped, and no split amount is
-- rewritten, so historical balances are preserved cent-for-cent:
--   * a legacy itemized expense keeps its equal-remainder split; the
--     remainder becomes one explicit unaccounted charge allocated
--     equally (source "legacy"), which recomposes to the same amounts;
--   * proportional-to-basis allocation applies only to new expenses
--     and explicit re-splits, never retroactively;
--   * the legacy Expense.receiptId pointer stays and keeps working;
--     Receipt.expenseId/role are backfilled from it.
-- Production application is REQUIRED before merge (Dec 16 lesson).
-- Note: this migration does not touch any local-only demo tables; a
-- local demo schema layered on top must be reapplied after it, as with
-- every main merge.

-- AlterTable: expense split mode + optimistic-concurrency version.
ALTER TABLE "Expense" ADD COLUMN "splitMode" TEXT;
ALTER TABLE "Expense" ADD COLUMN "splitValues" JSONB;
ALTER TABLE "Expense" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable: per-person composition breakdown on splits.
ALTER TABLE "ExpenseSplit" ADD COLUMN "itemsInCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ExpenseSplit" ADD COLUMN "taxInCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ExpenseSplit" ADD COLUMN "tipInCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ExpenseSplit" ADD COLUMN "feesInCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ExpenseSplit" ADD COLUMN "discountsInCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ExpenseSplit" ADD COLUMN "unaccountedInCents" INTEGER NOT NULL DEFAULT 0;

-- AlterTable: many receipts per expense, with role and content hash.
ALTER TABLE "Receipt" ADD COLUMN "expenseId" TEXT;
ALTER TABLE "Receipt" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'other';
ALTER TABLE "Receipt" ADD COLUMN "contentHash" TEXT;

-- CreateTable: bill-composition charge lines.
CREATE TABLE "ExpenseCharge" (
    "id" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amountInCents" INTEGER NOT NULL,
    "allocation" TEXT NOT NULL DEFAULT 'inherit',
    "selectedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "source" TEXT NOT NULL DEFAULT 'manual',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseCharge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExpenseCharge_expenseId_sortOrder_idx" ON "ExpenseCharge"("expenseId", "sortOrder");
CREATE INDEX "Receipt_expenseId_idx" ON "Receipt"("expenseId");
CREATE INDEX "Receipt_contentHash_idx" ON "Receipt"("contentHash");

ALTER TABLE "ExpenseCharge" ADD CONSTRAINT "ExpenseCharge_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: receipts belong to the expense that pointed at them.
-- Role is "itemized" when that expense has receipt items, else "other".
UPDATE "Receipt" r
SET "expenseId" = e."id",
    "role" = CASE WHEN EXISTS (SELECT 1 FROM "ExpenseItem" i WHERE i."expenseId" = e."id")
                  THEN 'itemized' ELSE 'other' END
FROM "Expense" e
WHERE e."receiptId" = r."id" AND r."expenseId" IS NULL;

-- Backfill: expenses with items were split by items. Non-itemized
-- legacy expenses keep splitMode NULL (mode unknown, never guessed).
UPDATE "Expense" e
SET "splitMode" = 'items'
WHERE e."splitMode" IS NULL
  AND EXISTS (SELECT 1 FROM "ExpenseItem" i WHERE i."expenseId" = e."id");

-- Backfill: the legacy equal remainder (total - items) as one explicit
-- equal-allocated unaccounted charge. Recomposing items + this charge
-- reproduces the stored splits exactly; nothing is re-allocated
-- proportionally behind anyone's back.
INSERT INTO "ExpenseCharge" ("id", "expenseId", "kind", "label", "amountInCents", "allocation", "selectedUserIds", "source", "sortOrder")
SELECT 'chg_legacy_' || e."id",
       e."id",
       'unaccounted',
       'Tax, tip and extras',
       e."amountInCents" - COALESCE((SELECT SUM(i."amountInCents") FROM "ExpenseItem" i WHERE i."expenseId" = e."id"), 0),
       'equal',
       ARRAY[]::TEXT[],
       'legacy',
       0
FROM "Expense" e
WHERE EXISTS (SELECT 1 FROM "ExpenseItem" i WHERE i."expenseId" = e."id")
  AND e."amountInCents" <> COALESCE((SELECT SUM(i."amountInCents") FROM "ExpenseItem" i WHERE i."expenseId" = e."id"), 0)
  AND NOT EXISTS (SELECT 1 FROM "ExpenseCharge" c WHERE c."expenseId" = e."id");

-- Backfill: legacy breakdowns carry the whole owed amount as
-- unaccounted so every breakdown row sums to the stored split.
UPDATE "ExpenseSplit"
SET "unaccountedInCents" = "amountOwedInCents"
WHERE "itemsInCents" = 0 AND "taxInCents" = 0 AND "tipInCents" = 0
  AND "feesInCents" = 0 AND "discountsInCents" = 0 AND "unaccountedInCents" = 0
  AND "amountOwedInCents" <> 0;
