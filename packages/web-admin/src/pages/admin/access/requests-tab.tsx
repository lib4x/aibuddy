import { useState } from "react";
import { CheckCircle, RefreshCw, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RbacChangeRequestSummary } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@aibuddy/app/components/ui/select";
import {
  useApproveChangeRequest,
  useChangeRequests,
  useRejectChangeRequest,
  useWithdrawChangeRequest,
} from "@aibuddy/web-admin/hooks/use-rbac";

const PAGE_SIZE = 20;

const STATUSES = ["", "pending", "approved", "rejected", "withdrawn"] as const;

function statusBadgeVariant(
  status: string,
): "default" | "secondary" | "destructive" | "outline" {
  if (status === "approved") return "default";
  if (status === "rejected") return "destructive";
  if (status === "withdrawn") return "secondary";
  return "outline";
}

function formatAt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function RequestRow({ item }: { item: RbacChangeRequestSummary }) {
  const { t } = useTranslation("rbac");
  const approve = useApproveChangeRequest();
  const reject = useRejectChangeRequest();
  const withdraw = useWithdrawChangeRequest();

  const busy = approve.isPending || reject.isPending || withdraw.isPending;

  return (
    <tr className="hover:bg-muted/30 border-b last:border-0">
      <td className="px-4 py-2 font-mono text-xs">{item.id}</td>
      <td className="px-4 py-2">{item.authorName ?? item.authorId}</td>
      <td className="px-4 py-2">
        <span className="line-clamp-1 max-w-xs text-sm">{item.reason}</span>
      </td>
      <td className="px-4 py-2">
        <Badge variant={statusBadgeVariant(item.status)} className="text-xs">
          {t(`changeRequests.status.${item.status}`, item.status)}
        </Badge>
      </td>
      <td className="text-muted-foreground px-4 py-2 text-xs">{item.itemCount}</td>
      <td className="text-muted-foreground whitespace-nowrap px-4 py-2 text-xs">
        {formatAt(item.createdAt)}
      </td>
      <td className="px-4 py-2">
        {item.status === "pending" && (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void approve.mutateAsync(item.id)}
              title={t("changeRequests.approve")}
            >
              <CheckCircle className="size-4 text-green-600" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void reject.mutateAsync(item.id)}
              title={t("changeRequests.reject")}
            >
              <XCircle className="size-4 text-red-500" />
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
}

export function RequestsTab() {
  const { t } = useTranslation("rbac");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");

  const { data, isFetching, refetch } = useChangeRequests({
    page,
    pageSize: PAGE_SIZE,
    status: status || undefined,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function onStatusChange(value: string) {
    setStatus(value);
    setPage(1);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b px-4 py-2">
        <Select value={status} onValueChange={onStatusChange}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder={t("changeRequests.filterAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">{t("changeRequests.filterAll")}</SelectItem>
            {STATUSES.filter(Boolean).map((s) => (
              <SelectItem key={s} value={s}>
                {t(`changeRequests.status.${s}`, s)}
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
          <p className="text-muted-foreground px-4 py-8 text-center text-sm">
            {t("changeRequests.empty")}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colId")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colAuthor")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colReason")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colStatus")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colItems")}</th>
                <th className="text-muted-foreground px-4 py-2 text-left font-medium">{t("changeRequests.colCreated")}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <RequestRow key={item.id} item={item} />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t px-4 py-2 text-sm">
          <span className="text-muted-foreground">
            {t("changeRequests.pageInfo", { page, total: totalPages })}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p - 1)}
              disabled={page <= 1}
            >
              {t("actions.previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => p + 1)}
              disabled={page >= totalPages}
            >
              {t("actions.next")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
