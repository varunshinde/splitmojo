-- #157 performance: hot-path indexes proven by PK shape.
-- ExpenseSplit PK is (expenseId, userId); "expenses I participate in"
-- filters splits by userId on every hot page. GroupMember PK is
-- (userId, groupId); members-of-group lookups filter by groupId.
-- Additive only; no data change. Production application required
-- before/at merge (Dec 16 migration gate).
CREATE INDEX IF NOT EXISTS "ExpenseSplit_userId_idx" ON "ExpenseSplit"("userId");
CREATE INDEX IF NOT EXISTS "GroupMember_groupId_idx" ON "GroupMember"("groupId");
