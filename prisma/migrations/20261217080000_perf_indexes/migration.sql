-- #157: intentionally no DDL in this migration.
-- The planned indexes (ExpenseSplit(userId), GroupMember(groupId))
-- cannot be created by the app/CI database users (42501: must be
-- owner of table; tables are owned by neondb_owner). They are split
-- out as an owner-run follow-up on issue #157 with exact SQL for
-- production and test databases. This file exists so the migration
-- history stays linear after the first CI attempt recorded it.
SELECT 1;
