import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarClock, CreditCard, Diamond, Download, Plus, Settings, Sparkle, User, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { DataTable } from "@/components/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";

// ─── Types ───────────────────────────────────────────────────────────────────

type ModelTier = "lite" | "pro" | "ultra";
type InvoiceStatus = "unfunded" | "pending" | "paid";

interface Invoice {
  id: string;
  invoice_name: string;
  invoice_date: string;
  due_date: string;
  amount: number;
  status: InvoiceStatus;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const TIER_META: Record<
  ModelTier,
  {
    label: string;
    icon: LucideIcon;
    cardBg: string;
    iconBg: string;
    progressBar: string;
    progressTrack: string;
    accent: string;
    badgeBg: string;
  }
> = {
  lite: {
    label: "Lite",
    icon: Zap,
    cardBg: "bg-emerald-500/5 dark:bg-emerald-500/10",
    iconBg: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    progressBar: "bg-emerald-500",
    progressTrack: "bg-emerald-500/15",
    accent: "text-emerald-600 dark:text-emerald-400",
    badgeBg: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  pro: {
    label: "Pro",
    icon: Sparkle,
    cardBg: "bg-blue-500/5 dark:bg-blue-500/10",
    iconBg: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    progressBar: "bg-blue-500",
    progressTrack: "bg-blue-500/15",
    accent: "text-blue-600 dark:text-blue-400",
    badgeBg: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
  ultra: {
    label: "Ultra",
    icon: Diamond,
    cardBg: "bg-violet-500/5 dark:bg-violet-500/10",
    iconBg: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    progressBar: "bg-violet-500",
    progressTrack: "bg-violet-500/15",
    accent: "text-violet-600 dark:text-violet-400",
    badgeBg: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  },
};

const SAMPLE_CARDS = [
  { name: "Travis Fuller", last4: "6988", expires: "02/2024", gradient: "from-amber-400 to-orange-600", primary: true },
  {
    name: "Samantha Shelton",
    last4: "6988",
    expires: "02/2024",
    gradient: "from-blue-400 to-blue-600",
    primary: false,
  },
];

const SAMPLE_INVOICES: Invoice[] = [
  {
    id: "1",
    invoice_name: "DCL Solutions",
    invoice_date: "1658343600000",
    due_date: "1665082800000",
    amount: 31.8,
    status: "unfunded",
  },
  {
    id: "2",
    invoice_name: "Google Cloud Hosting",
    invoice_date: "1684177200000",
    due_date: "1674586800000",
    amount: 5.69,
    status: "unfunded",
  },
  {
    id: "3",
    invoice_name: "Anna Clarke - Employer",
    invoice_date: "1660071600000",
    due_date: "1681844400000",
    amount: 20.87,
    status: "pending",
  },
  {
    id: "4",
    invoice_name: "Google Cloud Hosting",
    invoice_date: "1658602800000",
    due_date: "1665169200000",
    amount: 4.11,
    status: "pending",
  },
  {
    id: "5",
    invoice_name: "AWS Service",
    invoice_date: "1685732400000",
    due_date: "1681671600000",
    amount: 44.53,
    status: "pending",
  },
  {
    id: "6",
    invoice_name: "Delta Tech",
    invoice_date: "1686769200000",
    due_date: "1667502000000",
    amount: 7.22,
    status: "paid",
  },
  {
    id: "7",
    invoice_name: "Anna Clarke - Employer",
    invoice_date: "1676055600000",
    due_date: "1677092400000",
    amount: 12.01,
    status: "paid",
  },
  {
    id: "8",
    invoice_name: "Delta Tech",
    invoice_date: "1682449200000",
    due_date: "1663268400000",
    amount: 18.48,
    status: "paid",
  },
  {
    id: "9",
    invoice_name: "Domain Registration",
    invoice_date: "1678734000000",
    due_date: "1687114800000",
    amount: 23.34,
    status: "unfunded",
  },
  {
    id: "10",
    invoice_name: "Anna Clarke - Employer",
    invoice_date: "1676228400000",
    due_date: "1676746800000",
    amount: 32.14,
    status: "unfunded",
  },
];

const STATUS_VARIANT: Record<InvoiceStatus, "default" | "secondary" | "outline"> = {
  paid: "default",
  pending: "secondary",
  unfunded: "outline",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatDate(ts: string) {
  return new Date(Number(ts)).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function TierProgressBar({ value, barClass, trackClass }: { value: number; barClass: string; trackClass: string }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full ${trackClass}`}>
      <div
        className={`h-full rounded-full transition-all duration-500 ${barClass}`}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

function PlanSection() {
  const { t } = useTranslation("settings");

  // TODO: fetch from API
  const tier: ModelTier = "pro";
  const meta = TIER_META[tier];
  const daysLeft = 18;
  const totalDays = 30;
  const periodProgress = Math.round(((totalDays - daysLeft) / totalDays) * 100);
  const creditsRemaining = 6800;
  const creditsTotal = 10000;
  const creditsUsed = creditsTotal - creditsRemaining;
  const creditsProgress = Math.round((creditsUsed / creditsTotal) * 100);

  return (
    <div className={cn("mt-5 rounded-xl px-5 py-4", meta.cardBg)}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className={cn("flex size-10 items-center justify-center rounded-lg", meta.iconBg)}>
            <meta.icon className="size-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold">{meta.label}</h3>
            <p className="text-muted-foreground text-xs">{t("billing.noExpiration", "No expiration")}</p>
          </div>
        </div>
        <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-medium", meta.badgeBg)}>
          {t("billing.currentPlan", "Current Plan")}
        </span>
      </div>

      {/* Stats */}
      <div className="divide-foreground/5 mt-4 grid gap-0 divide-y">
        <div className="py-3.5">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <CalendarClock className="text-muted-foreground size-3.5" />
              <span className="text-muted-foreground text-xs">{t("billing.period", "Period")}</span>
            </div>
            <span className={cn("text-xs font-medium", meta.accent)}>
              {t("billing.daysLeft", "{{days}} days left", { days: daysLeft })}
            </span>
          </div>
          <TierProgressBar value={periodProgress} barClass={meta.progressBar} trackClass={meta.progressTrack} />
        </div>

        <div className="py-3.5">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Zap className="text-muted-foreground size-3.5" />
              <span className="text-muted-foreground text-xs">{t("billing.credits", "Credits")}</span>
            </div>
            <span className={cn("text-xs font-medium", meta.accent)}>
              {t("billing.remaining", "{{count}} remaining", { count: creditsRemaining })}
            </span>
          </div>
          <TierProgressBar value={creditsProgress} barClass={meta.progressBar} trackClass={meta.progressTrack} />
        </div>
      </div>
    </div>
  );
}

function PaymentMethodsSection() {
  const { t } = useTranslation("settings");
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <>
      <div className="mt-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{t("billing.paymentMethods", "Payment Methods")}</p>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {t("billing.paymentMethodsDesc", "Manage your payment methods from here.")}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setModalOpen(true)} className="shrink-0">
            <Plus className="size-4" />
            {t("billing.newMethod", "New Method")}
          </Button>
        </div>

        <div className="-mx-6 mt-4 flex gap-3 overflow-x-auto px-6 sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          {SAMPLE_CARDS.map((card) => (
            <div key={card.name} className={cn("w-72 shrink-0 rounded-lg bg-gradient-to-br p-[3px]", card.gradient)}>
              <div className="bg-card rounded-lg p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="bg-muted h-5 w-12 rounded" />
                    <p className="mt-2 font-medium">{card.name}</p>
                    <p className="text-muted-foreground text-xs">•••• {card.last4}</p>
                  </div>
                  {card.primary && (
                    <Badge className="rounded-full text-xs uppercase">{t("billing.primary", "Primary")}</Badge>
                  )}
                </div>
                <div className="mt-4 flex items-end justify-between">
                  <p className="text-muted-foreground text-xs">
                    {t("billing.expires", "Expires {{date}}", { date: card.expires })}
                  </p>
                  <Button variant="ghost" size="sm" className="-mr-1 -mb-1 size-7 rounded-full p-0">
                    <Settings className="size-4" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("billing.addCard", "Add Card")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t("billing.cardHolder", "Card Holder Name")}</Label>
              <InputGroup>
                <InputGroupAddon>
                  <User className="size-4" />
                </InputGroupAddon>
                <InputGroupInput placeholder={t("billing.cardHolderPlaceholder", "Enter Card Holder Name")} />
              </InputGroup>
            </div>
            <div className="space-y-1.5">
              <Label>{t("billing.cardNumber", "Card Number")}</Label>
              <InputGroup>
                <InputGroupAddon>
                  <CreditCard className="size-4" />
                </InputGroupAddon>
                <InputGroupInput placeholder="4444 4444 4444 4444" />
              </InputGroup>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>{t("billing.expiresLabel", "Expires")}</Label>
                <Input placeholder="mm/yy" />
              </div>
              <div className="space-y-1.5">
                <Label>CVC</Label>
                <Input placeholder="•••" type="password" maxLength={3} />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t("billing.cancel", "Cancel")}
            </Button>
            <Button onClick={() => setModalOpen(false)}>{t("billing.save", "Save")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function useInvoiceColumns(): ColumnDef<Invoice>[] {
  const { t } = useTranslation("settings");

  return useMemo(
    () => [
      {
        id: "invoice_name",
        accessorKey: "invoice_name",
        header: t("billing.invoice", "Invoice"),
        cell: ({ row }) => <span className="font-medium">{row.original.invoice_name}</span>,
      },
      {
        id: "invoice_date",
        accessorKey: "invoice_date",
        header: t("billing.date", "Date"),
        cell: ({ row }) => <span className="text-muted-foreground">{formatDate(row.original.invoice_date)}</span>,
      },
      {
        id: "due_date",
        accessorKey: "due_date",
        header: t("billing.dueDate", "Due Date"),
        cell: ({ row }) => <span className="text-muted-foreground">{formatDate(row.original.due_date)}</span>,
      },
      {
        id: "amount",
        accessorKey: "amount",
        header: t("billing.amount", "Amount"),
        cell: ({ row }) => formatAmount(row.original.amount),
      },
      {
        id: "status",
        accessorKey: "status",
        header: t("billing.status", "Status"),
        cell: ({ row }) => (
          <Badge variant={STATUS_VARIANT[row.original.status]} className="capitalize">
            {row.original.status}
          </Badge>
        ),
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.status);
        },
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: () => (
          <Button variant="ghost" size="sm" className="size-8 p-0" asChild>
            <a href="#" download>
              <Download className="size-4" />
            </a>
          </Button>
        ),
      },
    ],
    [t],
  );
}

function InvoicesSection() {
  const { t } = useTranslation("settings");
  const columns = useInvoiceColumns();

  return (
    <div>
      <p className="font-medium">{t("billing.invoices", "Invoices")}</p>
      <p className="text-muted-foreground mt-0.5 text-sm">
        {t("billing.invoicesDesc", "List of invoices. You can view and download them from here.")}
      </p>
      <div className="mt-4">
        <DataTable<Invoice> columns={columns} data={SAMPLE_INVOICES} storageKey="billing-invoices" noPadding />
      </div>
    </div>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export function BillingPage() {
  const { t } = useTranslation("settings");

  return (
    <Island className="flex flex-1 flex-col">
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
          <div className="mx-auto max-w-3xl">
            <p className="text-muted-foreground text-sm">
              {t("billing.description", "Manage your billing and payments from here.")}
            </p>
            <Separator className="my-5" />
            <PlanSection />
            <PaymentMethodsSection />
            <Separator className="my-7" />
            <InvoicesSection />
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
