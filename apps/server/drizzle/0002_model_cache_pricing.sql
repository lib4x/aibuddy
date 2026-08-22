-- Per-model prompt-cache pricing: cache-write (creation) + cache-read (hit), $/1M tokens.
-- Mirrors input_price / output_price. NOT NULL DEFAULT 0 backfills existing rows; 0 = unset,
-- so computeCost falls back to its input-price multiple defaults (0.1x read / 1.25x write).
-- Applies to both the platform model catalog and per-user BYOK models.

ALTER TABLE "model" ADD COLUMN "cache_write_price" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "model" ADD COLUMN "cache_read_price" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_model" ADD COLUMN "cache_write_price" real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_model" ADD COLUMN "cache_read_price" real DEFAULT 0 NOT NULL;
