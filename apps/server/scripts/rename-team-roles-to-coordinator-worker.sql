-- Rename team roles: lead → coordinator, member → worker (+ column rename).
--
-- Matches the code rename (packages/common/src/types/team.ts: TEAM_ROLE_COORDINATOR
-- / TEAM_ROLE_WORKER; apps/server/src/db/schemas/team.ts: role varchar(20) default
-- 'worker', team.coordinator_agent_id). Server-only — desktop has no team tables.
--
-- Apply once, manually (psql / WebStorm), against the server's Postgres. Run BEFORE
-- deploying the renamed code (old value 'lead'/'member' rows must be migrated, and the
-- role column must be widened — 'coordinator' is 11 chars, old column was varchar(10)).
-- Idempotent-safe to re-run: the UPDATEs match only old values, the RENAME errors if
-- already applied (harmless — means it's done).

BEGIN;

-- team_member.role: widen (coordinator = 11 chars > old varchar(10)), remap values, new default
ALTER TABLE team_member ALTER COLUMN role TYPE varchar(20);
UPDATE team_member SET role = 'coordinator' WHERE role = 'lead';
UPDATE team_member SET role = 'worker' WHERE role = 'member';
ALTER TABLE team_member ALTER COLUMN role SET DEFAULT 'worker';

-- team.lead_agent_id → coordinator_agent_id
ALTER TABLE team RENAME COLUMN lead_agent_id TO coordinator_agent_id;

COMMIT;
