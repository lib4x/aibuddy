import { useState } from "react";
import dayjs from "dayjs";
import { Loader2, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAdminAdjustUserCredits, useAdminUserCredits } from "@/hooks/queries/use-admin";

import { PanelLoadingCard } from "./panel-loading-card";

export function CreditsPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const { data, isLoading } = useAdminUserCredits(userId);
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
    if (!canSubmit) return;
    adjust.mutate(
      { id: userId, amount: amountNum, description: reason.trim() },
      {
        onSuccess: () => {
          setAmount("");
          setReason("");
        },
      },
    );
  };

  if (isLoading) return <PanelLoadingCard />;

  const balance = data?.balance ?? 0;
  const recentLedger = data?.recentLedger ?? [];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("userDetail.credits.title")}</CardTitle>
          <CardDescription>{t("userDetail.credits.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="bg-muted/40 flex items-center gap-4 rounded-lg p-4">
            <div className="bg-background flex size-12 shrink-0 items-center justify-center rounded-full">
              <Wallet className="text-primary size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-xs">{t("userDetail.credits.balance")}</p>
              <p className="text-2xl font-semibold tabular-nums">{balance.toLocaleString()}</p>
              {data?.periodEnd && (
                <p className="text-muted-foreground text-xs">
                  {t("userDetail.credits.period")}: {dayjs(data.periodStart).format("YYYY-MM-DD")} –{" "}
                  {dayjs(data.periodEnd).format("YYYY-MM-DD")}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div>
              <p className="text-sm font-medium">{t("userDetail.credits.adjustTitle")}</p>
              <p className="text-muted-foreground text-xs">{t("userDetail.credits.adjustHint")}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[160px_1fr_auto]">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("userDetail.credits.amount")}</Label>
                <Input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={t("userDetail.credits.amountPlaceholder")}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("userDetail.credits.reason")}</Label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t("userDetail.credits.reasonPlaceholder")}
                />
              </div>
              <div className="flex items-end">
                <Button onClick={handleSubmit} disabled={!canSubmit || adjust.isPending} className="w-full md:w-auto">
                  {adjust.isPending && <Loader2 className="size-3.5 animate-spin" />}
                  {adjust.isPending ? t("userDetail.credits.submitting") : t("userDetail.credits.submit")}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("userDetail.credits.ledgerTitle")}</CardTitle>
        </CardHeader>
        <CardContent>
          {recentLedger.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">{t("userDetail.credits.ledgerEmpty")}</p>
          ) : (
            <div className="border-border overflow-hidden rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-muted-foreground text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">{t("userDetail.credits.colType")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("userDetail.credits.colAmount")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("userDetail.credits.colBalance")}</th>
                    <th className="px-3 py-2 text-left font-medium">{t("userDetail.credits.colDescription")}</th>
                    <th className="px-3 py-2 text-left font-medium">{t("userDetail.credits.colWhen")}</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {recentLedger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-3 py-2">
                        <Badge variant="secondary" className="text-2xs">
                          {entry.type}
                        </Badge>
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right font-mono tabular-nums",
                          entry.amount > 0
                            ? "text-green-700 dark:text-green-400"
                            : entry.amount < 0
                              ? "text-red-700 dark:text-red-400"
                              : "",
                        )}
                      >
                        {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
                      </td>
                      <td className="text-muted-foreground px-3 py-2 text-right font-mono tabular-nums">
                        {entry.balanceAfter}
                      </td>
                      <td className="text-muted-foreground max-w-xs truncate px-3 py-2">{entry.description ?? "—"}</td>
                      <td className="text-muted-foreground px-3 py-2 text-xs whitespace-nowrap">
                        {dayjs(entry.createdAt).format("YYYY-MM-DD HH:mm")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
