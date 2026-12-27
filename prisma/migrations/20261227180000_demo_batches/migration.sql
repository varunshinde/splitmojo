-- Admin demo-data tool: batch + manifest tables. New tables only; no
-- existing table is altered, so the running site is unaffected both
-- before and after this is applied.
-- Production application is REQUIRED before merge (Dec 16 lesson).

-- CreateTable
CREATE TABLE "DemoBatch" (
    "id" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "createdByAdminId" TEXT NOT NULL,
    "kinds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "DemoBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoRow" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "table" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,

    CONSTRAINT "DemoRow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DemoBatch_targetUserId_removedAt_idx" ON "DemoBatch"("targetUserId", "removedAt");

-- CreateIndex
CREATE INDEX "DemoBatch_createdAt_idx" ON "DemoBatch"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DemoRow_batchId_table_rowId_key" ON "DemoRow"("batchId", "table", "rowId");

-- CreateIndex
CREATE INDEX "DemoRow_batchId_idx" ON "DemoRow"("batchId");

-- AddForeignKey
ALTER TABLE "DemoRow" ADD CONSTRAINT "DemoRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "DemoBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
