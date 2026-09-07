/**
 * Billing configuration (see docs/model-interaction-observability-design.md, Phase 2).
 *
 * `BILLING_MODE` gates the cutover from the legacy flat rate to per-model cost-based
 * billing. Defaults to `flat` (current behavior) so the cost path can ship dark and be
 * flipped on per environment once verified.
 */
export type BillingMode = "flat" | "cost";

/** `flat` = legacy tokens/creditRate. `cost` = per-model cost via the `model` pricing table. */
export const BILLING_MODE: BillingMode = process.env.BILLING_MODE === "cost" ? "cost" : "flat";

/**
 * Per-round billing (fixes the HITL under-billing leak). When OFF (default), a turn
 * bills once per assistant message keyed by `{taskId}:{messageId}` — so a HITL resume
 * (which reuses the same messageId) no-ops on the idempotency key and its tokens are
 * free. When ON, each round bills its own delta keyed by `{taskId}:{messageId}:{cumTokens}`,
 * so every HITL continuation is charged exactly once. Default OFF = current behavior;
 * flip on after verifying in staging.
 */
export const BILLING_PER_ROUND: boolean = process.env.BILLING_PER_ROUND === "true";

/**
 * The money one credit is worth — same currency/denomination as the `model` table's
 * prices (per-1M-token). `credits = ceil(turnCost / CREDIT_VALUE)`. TUNE THIS to your
 * pricing before enabling `BILLING_MODE=cost`; the default is a placeholder.
 */
export const CREDIT_VALUE = Number(process.env.CREDIT_VALUE) || 0.01;
