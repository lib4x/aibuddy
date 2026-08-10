-- Convert chat-domain timestamp columns from `timestamp without time zone` to
-- `timestamptz`. Root fix for the created_at / updated_at timezone skew:
-- `defaultNow()` wrote DB-side `now()` (UTC wall-clock) while app updates wrote
-- JS `new Date()`, which node-postgres serialized in the Node process's local
-- timezone. Into a tz-less column the two sources disagreed by the local UTC
-- offset (~8h), so a row's created_at and updated_at looked hours apart.
--
-- With timestamptz, both `now()` and the JS `Date` driver path store the true
-- absolute instant, so no source can drift again.
--
-- USING ... AT TIME ZONE 'UTC': existing stored wall-clocks are interpreted as
-- UTC — correct for the dominant `defaultNow()` source on a UTC database. Rows
-- previously touched by a non-UTC `new Date()` update stay offset (unavoidable
-- legacy drift); all writes from here on are correct.

ALTER TABLE "chat_conversation"
  ALTER COLUMN "last_message_at" TYPE timestamptz USING "last_message_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at"      TYPE timestamptz USING "created_at"      AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at"      TYPE timestamptz USING "updated_at"      AT TIME ZONE 'UTC';

ALTER TABLE "chat_member"
  ALTER COLUMN "joined_at" TYPE timestamptz USING "joined_at" AT TIME ZONE 'UTC';

ALTER TABLE "chat_message"
  ALTER COLUMN "created_at" TYPE timestamptz USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" TYPE timestamptz USING "updated_at" AT TIME ZONE 'UTC';

ALTER TABLE "chat_nudge_run"
  ALTER COLUMN "fired_at" TYPE timestamptz USING "fired_at" AT TIME ZONE 'UTC';

ALTER TABLE "chat_message_read_receipt"
  ALTER COLUMN "read_at" TYPE timestamptz USING "read_at" AT TIME ZONE 'UTC';
