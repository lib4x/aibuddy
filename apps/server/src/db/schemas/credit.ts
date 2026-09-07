import { relations } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Credit Balance
// ============================================================================

export const creditBalance = pgTable(
  "credit_balance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
    credits: integer("credits").default(0).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).defaultNow().notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("credit_balance_user_id_idx").on(t.userId), index("credit_balance_period_end_idx").on(t.periodEnd)],
);

// ============================================================================
// Credit Ledger
// ============================================================================

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 20 }).notNull(),
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    description: text("description"),
    referenceId: text("reference_id"),
    // Product surface this charge came from (task / chat / team). Null = unattributed
    // (legacy rows + the flat-mode task job path). Used only for the consumption breakdown.
    source: varchar("source", { length: 20 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("credit_ledger_user_id_idx").on(t.userId),
    index("credit_ledger_type_idx").on(t.type),
    index("credit_ledger_created_at_idx").on(t.createdAt),
    uniqueIndex("credit_ledger_reference_id_uniq").on(t.referenceId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const creditBalanceRelations = relations(creditBalance, ({ one }) => ({
  user: one(user, { fields: [creditBalance.userId], references: [user.id] }),
}));

export const creditLedgerRelations = relations(creditLedger, ({ one }) => ({
  user: one(user, { fields: [creditLedger.userId], references: [user.id] }),
}));
