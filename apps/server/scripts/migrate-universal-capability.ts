/**
 * One-off migration — "capability universal, tier = quota" redesign.
 *
 * Brings EXISTING deployments in line with db-seed.ts (new deployments already
 * seed this shape). Two changes, both idempotent — safe to re-run:
 *
 *   1. tier_configs: every tier gets the FULL toolset + a uniform 200-step budget.
 *      Capability no longer differs by tier — only QUOTA (monthly_credits + overage)
 *      and the default model do. Crippling a basic user's capability reads as "the
 *      product is weak" and kills conversion; metering usage lets everyone feel the
 *      full value and upgrade for more.
 *
 *   2. models: every model.min_tier drops to "lite" — all platform models are usable
 *      by all tiers (BYOK already bypasses tier; the per-tier default model steers
 *      cost, and credits + overage are the real cost control).
 *
 * The tool list is DERIVED from the shared registry (TOOL_CONFIG_METAS), identical
 * to db-seed.ts, so a future tool reaches every tier with zero drift.
 *
 * Usage: pnpm --filter @aibuddy/server db:migrate:universal-capability
 */

import "dotenv/config";

import { TOOL_CONFIG_METAS } from "@aibuddy/common";

import { db } from "../src/db";
import { model, tierConfig } from "../src/db/schemas";

const CAPABILITY_TOOLS = TOOL_CONFIG_METAS.map((m) => m.key);
const MAX_STEPS = 200;

async function main(): Promise<void> {
  console.log("→ Flattening tier capability (all tiers → full toolset + 200 steps)…");
  const tiers = await db
    .update(tierConfig)
    .set({ allowedTools: CAPABILITY_TOOLS, maxSteps: MAX_STEPS })
    .returning({ tier: tierConfig.tier });
  console.log(
    `  ✓ ${tiers.length} tier(s): ${tiers.map((t) => t.tier).join(", ") || "(none)"}  →  ${CAPABILITY_TOOLS.length} tools each`,
  );

  console.log('→ Opening model access (all models → min_tier "lite")…');
  const models = await db.update(model).set({ minTier: "lite" }).returning({ slug: model.slug });
  console.log(`  ✓ ${models.length} model(s) set to min_tier "lite"`);

  console.log("✓ Migration complete.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("✗ Migration failed:", err);
    process.exit(1);
  });
