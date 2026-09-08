import { useState } from "react";
import { CalendarClock, CircleDollarSign, Diamond, Sparkles, Star, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CreditTransaction, UserTier } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { DEFAULT_PAGE_SIZE, Pagination } from "@/components/pagination";
import { Badge } from "@/components/ui/badge";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { useCreditHistory, useCreditSummary, useSubscription } from "@/hooks/queries/use-credit";

import { SettingsSection } from "./settings-ui";

// ─── Constants ───────────────────────────────────────────────────────────────

// Icon is tinted per tier on a neutral chip — matches the admin TierConfigPanel
// convention (green / blue / purple). The tint lives on the icon only, never the card.
const TIER_META: Record<UserTier, { label: string; icon: LucideIcon; color: string }> = {
  free: { label: "Free", icon: Sparkles, color: "text-muted-foreground" },
  lite: { label: "Lite", icon: Zap, color: "text-green-600 dark:text-green-500" },
  pro: { label: "Pro", icon: Star, color: "text-blue-600 dark:text-blue-500" },
  ultra: { label: "Ultra", icon: Diamond, color: "text-purple-600 dark:text-purple-500" },
};

const DAY_MS = 86_400_000;

// ─── Sub-components ──────────────────────────────────────────────────────────

/** A single stat tile (period / credits) — a heading, a headline value, optional bar. */
function StatTile({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) {
  return (
    <div className="bg-muted/40 rounded-md border p-4">
      <div className="mb-2 flex items-center gap-1.5">
        <Icon className="text-muted-foreground size-3.5" />
        <span className="text-muted-foreground text-xs font-medium">{label}</span>
      </div>
      {children}
    </div>
  );
}

function PlanCardSkeleton() {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-md" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-24 rounded-md" />
        <Skeleton className="h-24 rounded-md" />
      </div>
    </div>
  );
}

function PlanCard() {
  const { t, i18n } = useTranslation("settings");
  const { data: subscription, isLoading: subLoading } = useSubscription();
  const { data: summary, isLoading: summaryLoading } = useCreditSummary();

  if (subLoading || summaryLoading || !subscription || !summary) {
    return <PlanCardSkeleton />;
  }

  const meta = TIER_META[subscription.tier];
  const Icon = meta.icon;

  const expiresLabel = subscription.expiresAt
    ? t("billing.expires", "Expires {{date}}", {
        date: new Date(subscription.expiresAt).toLocaleDateString(i18n.language, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      })
    : t("billing.noExpiration", "No expiration");

  const now = Date.now();
  const start = new Date(summary.periodStart).getTime();
  const end = summary.periodEnd ? new Date(summary.periodEnd).getTime() : start + 30 * DAY_MS;
  const span = end - start;
  const periodProgress = span > 0 ? Math.min(100, Math.max(0, ((now - start) / span) * 100)) : 0;
  const daysLeft = Math.max(0, Math.ceil((end - now) / DAY_MS));

  // Reconciling identity: consumed + remaining = credits available this period.
  const budget = summary.consumed + summary.remaining;
  const usedPct = budget > 0 ? Math.min(100, (summary.consumed / budget) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="bg-muted flex size-10 items-center justify-center rounded-md">
            <Icon className={cn("size-5", meta.color)} />
          </div>
          <div className="min-w-0">
            <h3 className="text-base leading-tight font-semibold">{meta.label}</h3>
            <p className="text-muted-foreground text-xs">{expiresLabel}</p>
          </div>
        </div>
        <Badge variant="secondary">{t("billing.currentPlan", "Current Plan")}</Badge>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2">
        <StatTile icon={CalendarClock} label={t("billing.period", "Billing period")}>
          <p className="text-lg font-semibold">{t("billing.daysLeft", "{{days}} days left", { days: daysLeft })}</p>
          <div className="bg-muted mt-3 h-1.5 w-full overflow-hidden rounded-full">
            <div
              className="bg-primary h-full rounded-full transition-all duration-500"
              style={{ width: `${periodProgress}%` }}
            />
          </div>
        </StatTile>

        <StatTile icon={CircleDollarSign} label={t("billing.credits", "Credits")}>
          <p className="text-lg font-semibold">
            {summary.remaining.toLocaleString(i18n.language)}{" "}
            <span className="text-muted-foreground text-xs font-normal">{t("billing.remaining", "remaining")}</span>
          </p>
          <div className="bg-muted mt-3 h-1.5 w-full overflow-hidden rounded-full">
            <div
              className="bg-primary h-full rounded-full transition-all duration-500"
              style={{ width: `${usedPct}%` }}
            />
          </div>
          <p className="text-muted-foreground mt-1.5 text-xs">
            {t("billing.usedThisPeriod", "{{n}} used this period", {
              n: summary.consumed.toLocaleString(i18n.language),
            })}
          </p>
        </StatTile>
      </div>

      {/* Consumption by source — the parts sum to `consumed` (unattributed → "other"). */}
      {summary.bySource.length > 0 && (
        <div>
          <p className="text-muted-foreground mb-2 text-xs font-medium">
            {t("billing.bySource", "Consumption by source")}
          </p>
          <div className="space-y-2">
            {summary.bySource.map((s) => {
              const pct = summary.consumed > 0 ? (s.consumed / summary.consumed) * 100 : 0;
              return (
                <div key={s.source} className="flex items-center gap-3">
                  <span className="w-14 shrink-0 text-xs capitalize">{t(`billing.source.${s.source}`, s.source)}</span>
                  <div className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                    <div className="bg-primary h-full rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-muted-foreground w-16 shrink-0 text-right text-xs tabular-nums">
                    {s.consumed.toLocaleString(i18n.language)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Thousand-separate standalone integers in a ledger description (skips decimals like "$0.001234"). */
function formatLedgerText(text: string, locale: string): string {
  return text.replace(/(?<![\d.])\d{4,}(?![\d.])/g, (m) => Number(m).toLocaleString(locale));
}

/** One ledger row — description + date on the left, signed amount + running balance on the right. */
function TransactionRow({ txn }: { txn: CreditTransaction }) {
  const { t, i18n } = useTranslation("settings");
  const isCredit = txn.amount >= 0;
  const typeLabel = t(`billing.txnType.${txn.type}`, txn.type);
  const date = new Date(txn.createdAt).toLocaleDateString(i18n.language, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-2xs shrink-0 capitalize">
            {typeLabel}
          </Badge>
          <p className="text-muted-foreground truncate text-xs">{date}</p>
        </div>
        {txn.description && <p className="mt-1 truncate text-sm">{formatLedgerText(txn.description, i18n.language)}</p>}
      </div>
      <div className="shrink-0 text-right">
        <p className={cn("text-sm font-semibold tabular-nums", isCredit ? "text-green-600 dark:text-green-500" : "")}>
          {isCredit ? "+" : ""}
          {txn.amount.toLocaleString(i18n.language)}
        </p>
        <p className="text-muted-foreground text-2xs tabular-nums">
          {t("billing.balanceAfter", "Balance {{n}}", { n: txn.balanceAfter.toLocaleString(i18n.language) })}
        </p>
      </div>
    </div>
  );
}

function TransactionHistory() {
  const { t } = useTranslation("settings");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const { data, isLoading } = useCreditHistory(page, pageSize);
  const items = data?.items ?? [];

  return (
    <SettingsSection
      title={t("billing.history", "Transaction history")}
      description={t("billing.historyDesc", "Every credit granted and consumed — the complete ledger.")}
    >
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-sm">
          {t("billing.noHistory", "No transactions yet.")}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="divide-y">
            {items.map((txn) => (
              <TransactionRow key={txn.id} txn={txn} />
            ))}
          </div>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}
    </SettingsSection>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export function BillingPage() {
  const { t } = useTranslation("settings");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.billing", "Billing") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-4xl space-y-4">
            <SettingsSection
              title={t("billing.plan", "Plan")}
              description={t("billing.description", "Your current subscription plan and usage.")}
            >
              <PlanCard />
            </SettingsSection>
            <TransactionHistory />
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
