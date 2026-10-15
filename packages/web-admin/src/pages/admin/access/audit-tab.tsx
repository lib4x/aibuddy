import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@aibuddy/app/components/ui/select";
import { useAuditLog } from "@aibuddy/web-admin/hooks/use-rbac";

const PAGE_SIZE = 50;

const TARGET_TYPES = ["", "role", "permission", "user_role", "org", "rule"] as const;

function actionBadgeVariant(action: string): "default" | "secondary" | "destructive" | "outline" {
  if (action.endsWith(".created") || action.endsWith(".joined")) return "default";
  if (action.endsWith(".deleted") || action.endsWith(".disabled") || action === "user.disabled") return "destructive";
  if (action.endsWith(".revoked")) return "secondary";
  return "outline";
}

function formatAt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" });
}

export function AuditTab() {
  const { t } = useTranslation("rbac");
  const [page, setPage] = useState(1);
  const [targetType, setTargetType] = useState("");

  const { data, isFetching, refetch } = useAuditLog({
    page,
    pageSize: PAGE_SIZE,
    targetType: targetType || undefined,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function onTargetTypeChange(value: string) {
    setTargetType(value);
    setPage(1);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b px-4 py-2">
        <Select value={targetType} onValueChange={onTargetTypeChange}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder={t("audit.filterAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">{t("audit.filterAll")}</SelectItem>
            {TARGET_TYPES.filter(Boolean).map((tt) => (
              <SelectItem key={tt} value={tt}>
                {t(`audit.type.${tt}`, tt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="ml-auto"
        >
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <div className="flex-1 overflow-auto">
        {items.length === 0 && !isFetching ? (
          <p className="text-muted-foreground px-4 py-8 text-center text-sm">{t("audit.empty")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("audit.colTime")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("audit.colActor")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("audit.colAction")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("audit.colTarget")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <tr key={entry.id} className="hover:bg-muted/30 border-b last:border-0">
                  <td className="text-muted-foreground whitespace-nowrap px-4 py-2">{formatAt(entry.at)}</td>
                  <td className="px-4 py-2">{entry.actorName ?? entry.actorId}</td>
                  <td className="px-4 py-2">
                    <Badge variant={actionBadgeVariant(entry.action)} className="font-mono text-xs">
                      {entry.action}
                    </Badge>
                  </td>
                  <td className="text-muted-foreground px-4 py-2">
                    <span className="font-medium">{entry.targetType}</span>
                    <span className="ml-1 text-xs opacity-70">{entry.targetId}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t px-4 py-2 text-sm">
          <span className="text-muted-foreground">
            {t("audit.pageInfo", { page, total: totalPages })}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1}>
              {t("actions.previous")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p + 1)} disabled={page >= totalPages}>
              {t("actions.next")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
