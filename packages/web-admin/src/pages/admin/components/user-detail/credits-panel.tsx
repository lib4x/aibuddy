import { useState } from "react";
import dayjs from "dayjs";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Pagination } from "@aibuddy/app/components/pagination";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminAdjustUserCredits, useAdminUserCredits } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { PanelLoadingCard } from "./panel-loading-card";

const DEFAULT_PAGE_SIZE = 20;

export function CreditsPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerPageSize, setLedgerPageSize] = useState(DEFAULT_PAGE_SIZE);
  const { data, isLoading } = useAdminUserCredits(userId, ledgerPage, ledgerPageSize);
  const canAdjust = useAdminAction("billing.manage");
  const adjust = useAdminAdjustUserCredits();

  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  const amountNum = Number(amount);
  const canSubmit =
    amount.length > 0 &&
    Number.isFinite(amountNum) &&
    Number.isInteger(amountNum) &&
    amountNum !== 0 &&
    reason.trim().length > 0;

  const handleSubmit = () => {
    if (!canSubmit || !canAdjust) return;
    adjust.mutate(
      { id: userId, amount: amountNum, description: reason.trim() },
      {
        onSuccess: () => {
          setAmount("");
          setReason("");
          setLedgerPage(1);
        },
      },
    );
  };

  const handleLedgerPageSizeChange = (s: number) => {
    setLedgerPageSize(s);
    setLedgerPage(1);
  };

  if (isLoading) return <PanelLoadingCard />;

  const balance = data?.balance ?? 0;
  const ledger = data?.ledger;
  const ledgerItems = ledger?.items ?? [];
  const ledgerTotal = ledger?.total ?? 0;

  return (
    <div className="grid grid-cols-2 items-start gap-4">
      {/* ── Left: Balance + adjust ── */}
      <Card>
        <CardContent className="pt-6">
          {/* Balance */}
          <div className="border-border mb-5 border-b pb-5">
            <p className="text-muted-foreground text-xs tracking-wide uppercase">{t("userDetail.credits.balance")}</p>
            <p className="mt-1 text-4xl leading-none font-bold tabular-nums">{balance.toLocaleString()}</p>
            {data?.periodEnd && (
              <p className="text-muted-foreground mt-2 text-xs">
                {dayjs(data.periodStart).format("MMM D")} – {dayjs(data.periodEnd).format("MMM D, YYYY")}
              </p>
            )}
          </div>

          {/* Adjust form */}
          <div className="space-y-3">
            <p className="text-sm font-medium">{t("userDetail.credits.adjustTitle")}</p>
            <p className="text-muted-foreground text-xs">{t("userDetail.credits.adjustHint")}</p>
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  {t("userDetail.credits.amount")}
                </Label>
                <Input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={t("userDetail.credits.amountPlaceholder")}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  {t("userDetail.credits.reason")}
                </Label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t("userDetail.credits.reasonPlaceholder")}
                />
              </div>
              <Button
                onClick={handleSubmit}
                disabled={!canAdjust || !canSubmit || adjust.isPending}
                size="sm"
                className="w-full"
              >
                {adjust.isPending && <Loader2 className="size-3.5 animate-spin" />}
                {adjust.isPending ? t("userDetail.credits.submitting") : t("userDetail.credits.submit")}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Right: Ledger ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">{t("userDetail.credits.ledgerTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {ledgerItems.length === 0 ? (
            <p className="text-muted-foreground px-6 py-8 text-center text-sm">{t("userDetail.credits.ledgerEmpty")}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-border border-b">
                      <th className="text-muted-foreground text-2xs px-4 py-2 text-left font-medium tracking-wide uppercase">
                        {t("userDetail.credits.colType")}
                      </th>
                      <th className="text-muted-foreground text-2xs px-4 py-2 text-right font-medium tracking-wide uppercase">
                        {t("userDetail.credits.colAmount")}
                      </th>
                      <th className="text-muted-foreground text-2xs px-4 py-2 text-right font-medium tracking-wide uppercase">
                        {t("userDetail.credits.colBalance")}
                      </th>
                      <th className="text-muted-foreground text-2xs px-4 py-2 text-left font-medium tracking-wide uppercase">
                        {t("userDetail.credits.colDescription")}
                      </th>
                      <th className="text-muted-foreground text-2xs px-4 py-2 text-left font-medium tracking-wide uppercase">
                        {t("userDetail.credits.colWhen")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerItems.map((entry) => (
                      <tr key={entry.id} className="border-border hover:bg-muted/30 border-b last:border-0">
                        <td className="px-4 py-2.5">
                          <Badge variant="secondary" className="text-2xs">
                            {entry.type}
                          </Badge>
                        </td>
                        <td
                          className={cn(
                            "px-4 py-2.5 text-right tabular-nums",
                            entry.amount > 0
                              ? "text-green-700 dark:text-green-400"
                              : entry.amount < 0
                                ? "text-red-700 dark:text-red-400"
                                : "",
                          )}
                        >
                          {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
                        </td>
                        <td className="text-muted-foreground px-4 py-2.5 text-right tabular-nums">
                          {entry.balanceAfter}
                        </td>
                        <td className="text-muted-foreground max-w-[140px] truncate px-4 py-2.5">
                          {entry.description ?? "—"}
                        </td>
                        <td className="text-muted-foreground px-4 py-2.5 text-xs whitespace-nowrap">
                          {dayjs(entry.createdAt).format("MM-DD HH:mm")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="border-border border-t px-4 py-3">
                <Pagination
                  page={ledgerPage}
                  pageSize={ledgerPageSize}
                  total={ledgerTotal}
                  onPageChange={setLedgerPage}
                  onPageSizeChange={handleLedgerPageSizeChange}
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
