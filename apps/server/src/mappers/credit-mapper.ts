import type { creditBalance, creditLedger, userSubscription } from "@/db/schemas";

type CreditBalanceRow = typeof creditBalance.$inferSelect;
type CreditLedgerRow = typeof creditLedger.$inferSelect;
type UserSubscriptionRow = typeof userSubscription.$inferSelect;

// ---- DB → API ----

export function toBalance(row: CreditBalanceRow) {
  return {
    credits: row.credits,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd?.toISOString() ?? null,
  };
}

export function toLedgerEntry(row: CreditLedgerRow) {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    description: row.description ?? "",
    referenceId: row.referenceId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toSubscription(row: UserSubscriptionRow) {
  return {
    id: row.id,
    tier: row.tier,
    source: row.source,
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}
