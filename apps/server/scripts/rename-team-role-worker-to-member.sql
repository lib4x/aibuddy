-- Rename team member role: worker → member.
--
-- Matches the code rename (packages/common/src/types/team.ts: TEAM_ROLE_WORKER →
-- TEAM_ROLE_MEMBER = "member"; apps/server/src/db/schemas/team.ts: role varchar(20)
-- default 'member'). The tool-layer already called the non-coordinator role "member"
-- (agent-loop deriving teamRole "lead" | "member"); this brings the persisted value
-- into line. Server-only — desktop has no team tables.
--
-- Apply once, manually (psql / WebStorm), against the server's Postgres. Run BEFORE
-- deploying the renamed code (old 'worker' rows must be remapped and the default reset).
-- Idempotent-safe to re-run: the UPDATE matches only the old value; the default reset
-- is harmless if already applied. 'coordinator' rows are untouched.

BEGIN;

-- team_member.role: remap value + new default. Column already varchar(20), no widen needed
-- ('member' = 6 chars < 'worker' = 6 chars).
UPDATE team_member SET role = 'member' WHERE role = 'worker';
ALTER TABLE team_member ALTER COLUMN role SET DEFAULT 'member';

COMMIT;
