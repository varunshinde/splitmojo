-- Remove the admin demo-data manifest tables (tool withdrawn Dec 27, 2026;
-- kept local-only by owner decision). Tables verified empty before applying.
DROP TABLE IF EXISTS "DemoRow";
DROP TABLE IF EXISTS "DemoBatch";
