-- Repo-wide follow-up to 0031: convert EVERY remaining `timestamp without time
-- zone` column in the public schema to `timestamptz`, so no table can reproduce
-- the created_at / updated_at skew (DB-side `now()` UTC vs app-side JS `new Date()`
-- serialized in the Node process local zone). 0031 handled the chat domain; this
-- sweeps agent / task / team / user (better-auth) / credit / model / schedule /
-- kanban / mcp / sandbox / … in one pass.
--
-- Done as a catalog-driven DO block rather than ~90 hand-written ALTERs: it can't
-- drift from the schema, and it's idempotent — once a column is timestamptz it no
-- longer matches `timestamp without time zone`, so re-runs (and the chat columns
-- already converted by 0031) are skipped.
--
-- USING ... AT TIME ZONE 'UTC': existing tz-less wall-clocks are interpreted as
-- UTC — correct for the dominant `defaultNow()` source on a UTC database. Rows
-- previously written by a non-UTC `new Date()` stay offset (unavoidable legacy
-- drift); all writes from here on store true instants.

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'timestamp without time zone'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE ''UTC''',
      r.table_name, r.column_name, r.column_name
    );
  END LOOP;
END $$;
