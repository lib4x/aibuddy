ALTER TABLE "user_subscription" ALTER COLUMN "tier" SET DEFAULT 'free';--> statement-breakpoint
ALTER TABLE "model" ALTER COLUMN "min_tier" SET DEFAULT 'free';--> statement-breakpoint
ALTER TABLE "mcp_server" ALTER COLUMN "min_tier" SET DEFAULT 'free';--> statement-breakpoint
ALTER TABLE "tier_config" ADD COLUMN "refill_period" varchar(20) DEFAULT 'monthly' NOT NULL;--> statement-breakpoint

-- ─────────────────────────────────────────────────────────────────────────────
-- Data migration: free-tier quota model (idempotent).
-- Free is the new default tier for signups — a small DAILY allotment; paid tiers refill
-- monthly. Every tier hard-stops ("block") at launch (no overage until payment infra exists).
-- Capability is NOT tier-scoped: access floors drop to 'free' so free = paid capability.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Insert the free tier config (cheap default model, like lite). Idempotent.
INSERT INTO "tier_config" (
  "tier", "display_name", "description", "default_model_id", "compaction_model_id",
  "allowed_tools", "max_steps", "monthly_credits", "refill_period", "credit_rate",
  "overage_strategy", "overage_limit", "is_default", "sort_order"
)
SELECT 'free', 'Free', 'Daily allowance to try the full product',
  (SELECT "id" FROM "model" WHERE "slug" = 'gpt-5.6-luna'),
  (SELECT "id" FROM "model" WHERE "slug" = 'gemini-3.5-flash-lite'),
  COALESCE((SELECT "allowed_tools" FROM "tier_config" WHERE "tier" = 'pro'), '[]'::jsonb),
  200, 80, 'daily', 1000, 'block', 0, true, 0
WHERE NOT EXISTS (SELECT 1 FROM "tier_config" WHERE "tier" = 'free');--> statement-breakpoint

-- 2. Retune paid tiers: new allotments, monthly cadence, hard-stop, drop the default flag.
UPDATE "tier_config" SET "monthly_credits" = 800,   "refill_period" = 'monthly', "overage_strategy" = 'block', "overage_limit" = 0, "is_default" = false, "sort_order" = 1 WHERE "tier" = 'lite';--> statement-breakpoint
UPDATE "tier_config" SET "monthly_credits" = 3000,  "refill_period" = 'monthly', "overage_strategy" = 'block', "overage_limit" = 0, "is_default" = false, "sort_order" = 2 WHERE "tier" = 'pro';--> statement-breakpoint
UPDATE "tier_config" SET "monthly_credits" = 10000, "refill_period" = 'monthly', "overage_strategy" = 'block', "overage_limit" = 0, "is_default" = false, "sort_order" = 3 WHERE "tier" = 'ultra';--> statement-breakpoint

-- 3. Lower every access floor to 'free' (tier gates quota only, never capability).
UPDATE "model" SET "min_tier" = 'free' WHERE "min_tier" <> 'free';--> statement-breakpoint
UPDATE "mcp_server" SET "min_tier" = 'free' WHERE "min_tier" <> 'free';--> statement-breakpoint
UPDATE "system_skill_setting" SET "min_tier" = 'free' WHERE "min_tier" IS NOT NULL AND "min_tier" <> 'free';--> statement-breakpoint

-- 4. Force a refill on next quota check: park period_start in the past so the lazy refill
--    grants each existing user their tier's allotment (old balances were never refilled).
UPDATE "credit_balance" SET "period_start" = to_timestamp(0);