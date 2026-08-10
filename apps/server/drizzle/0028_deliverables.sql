-- Deliverables — aggregation over the agent's `complete` tool.
--
-- Two grains: `delivery` (append-only event, one row per complete call) and
-- `delivery_artifact` (one row per (host_id, path), upserted in place — "keep only latest").
-- `host_id` is polymorphic (task.id | chat_conversation.id) → text, no FK. Ownership on user_id.

CREATE TABLE "delivery" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "host_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "summary" text NOT NULL,
  "paths" jsonb NOT NULL,
  "delivered_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE INDEX "delivery_user_id_idx" ON "delivery" USING btree ("user_id");--> statement-breakpoint

CREATE TABLE "delivery_artifact" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "host_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "path" text NOT NULL,
  "storage_key" text DEFAULT '' NOT NULL,
  "storage_type" varchar(16) DEFAULT '' NOT NULL,
  "media_type" varchar(255),
  "size" bigint DEFAULT 0 NOT NULL,
  "last_delivery_id" uuid NOT NULL,
  "last_delivered_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX "delivery_artifact_host_path_idx" ON "delivery_artifact" USING btree ("host_id","path");--> statement-breakpoint
CREATE INDEX "delivery_artifact_user_delivered_idx" ON "delivery_artifact" USING btree ("user_id","last_delivered_at");
