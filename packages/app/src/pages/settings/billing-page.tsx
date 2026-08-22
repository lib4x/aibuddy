import { CalendarClock, CircleDollarSign, Diamond, Star, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ModelTier } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { useCreditBalance, useSubscription } from "@/hooks/queries/use-credit";

import { SettingsSection } from "./settings-ui";

// ─── Constants ───────────────────────────────────────────────────────────────

// Icon is tinted per tier on a neutral chip — matches the admin TierConfigPanel
// convention (green / blue / purple). The tint lives on the icon only, never the card.
const TIER_META: Record<ModelTier, { label: string; icon: LucideIcon; color: string }> = {
  lite: { label: "Lite", icon: Zap, color: "text-green-600 dark:text-green-500" },
  pro: { label: "Pro", icon: Star, color: "text-blue-600 dark:text-blue-500" },
  ultra: { label: "Ultra", icon: Diamond, color: "text-purple-600 dark:text-purple-500" },
};

const DAY_MS = 86_400_000;

// ─── Sub-components ──────────────────────────────────────────────────────────

/** A single stat tile (period / credits) — a heading, a headline value, optional bar. */
function StatTile({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: React.ReactNode;
}) {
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
  const { data: balance, isLoading: balanceLoading } = useCreditBalance();

  if (subLoading || balanceLoading || !subscription || !balance) {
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
  const start = new Date(balance.periodStart).getTime();
  const end = new Date(balance.periodEnd).getTime();
  const span = end - start;
  const periodProgress = span > 0 ? Math.min(100, Math.max(0, ((now - start) / span) * 100)) : 0;
  const daysLeft = Math.max(0, Math.ceil((end - now) / DAY_MS));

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
            {balance.credits.toLocaleString(i18n.language)}{" "}
            <span className="text-muted-foreground text-xs font-normal">{t("billing.remaining", "remaining")}</span>
          </p>
        </StatTile>
      </div>
    </div>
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
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
