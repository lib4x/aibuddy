import { useState } from "react";
import dayjs from "dayjs";
import { Laptop, Loader2, Monitor, Smartphone, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Pagination } from "@aibuddy/app/components/pagination";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@aibuddy/app/components/ui/dialog";
import type { AdminSessionItem } from "@aibuddy/web-admin/contracts/admin.contract";
import {
  useAdminRevokeAllUserSessions,
  useAdminRevokeUserSession,
  useAdminUserSessions,
} from "@aibuddy/web-admin/hooks/use-admin";

const DEFAULT_PAGE_SIZE = 10;

const BROWSER_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/Edg\//, "Edge"],
  [/Chrome\//, "Chrome"],
  [/Firefox\//, "Firefox"],
  [/Safari\//, "Safari"],
];

const OS_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/Windows NT/, "Windows"],
  [/Mac OS X/, "macOS"],
  [/Android/, "Android"],
  [/iPhone|iPad|iOS/, "iOS"],
  [/Linux/, "Linux"],
];

function matchFirst(ua: string, patterns: ReadonlyArray<[RegExp, string]>) {
  return patterns.find(([re]) => re.test(ua))?.[1] ?? null;
}

function parseUserAgent(ua: string | null) {
  if (!ua) return { label: null, os: null };
  const browser = matchFirst(ua, BROWSER_PATTERNS);
  const os = matchFirst(ua, OS_PATTERNS);
  const label = [browser, os].filter(Boolean).join(" on ") || null;
  return { label, os };
}

function DeviceIcon({ os }: { os: string | null }) {
  if (os === "iOS" || os === "Android") return <Smartphone className="size-4" />;
  if (os === "macOS" || os === "Windows" || os === "Linux") return <Laptop className="size-4" />;
  return <Monitor className="size-4" />;
}

export function SessionsPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const { data, isLoading } = useAdminUserSessions(userId, page, pageSize);
  const revoke = useAdminRevokeUserSession();
  const revokeAll = useAdminRevokeAllUserSessions();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const sessions = data?.items ?? [];
  const total = data?.total ?? 0;

  const handleRevoke = (sessionId: string) => {
    setRevokingId(sessionId);
    revoke.mutate(
      { id: userId, sessionId },
      {
        onSettled: () => setRevokingId(null),
        onSuccess: () => {
          if (sessions.length === 1 && page > 1) setPage((p) => p - 1);
        },
      },
    );
  };

  const handleRevokeAll = () => {
    revokeAll.mutate(userId, {
      onSuccess: () => {
        setConfirmOpen(false);
        setPage(1);
      },
    });
  };

  const handlePageSizeChange = (s: number) => {
    setPageSize(s);
    setPage(1);
  };

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-0">
          <div>
            <CardTitle className="text-sm font-semibold">{t("userDetail.sessions.title")}</CardTitle>
            <p className="text-muted-foreground mt-0.5 text-xs">{t("userDetail.sessions.description")}</p>
          </div>
          {total > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmOpen(true)}
              disabled={revokeAll.isPending}
              className="text-destructive hover:text-destructive hover:border-destructive/40 shrink-0"
            >
              <Trash2 className="size-3.5" />
              {t("userDetail.sessions.revokeAll")}
            </Button>
          )}
        </CardHeader>
        <CardContent className="pt-4">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="text-muted-foreground size-5 animate-spin" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">{t("userDetail.sessions.empty")}</p>
          ) : (
            <>
              <ul className="divide-border divide-y">
                {sessions.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    onRevoke={() => handleRevoke(s.id)}
                    isRevoking={revokingId === s.id}
                  />
                ))}
              </ul>

              <div className="border-border mt-3 border-t pt-3">
                <Pagination
                  page={page}
                  pageSize={pageSize}
                  total={total}
                  onPageChange={setPage}
                  onPageSizeChange={handlePageSizeChange}
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("userDetail.sessions.confirmRevokeAll")}</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleRevokeAll} disabled={revokeAll.isPending}>
              {revokeAll.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {t("userDetail.sessions.revokeAll")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SessionRow({
  session,
  onRevoke,
  isRevoking,
}: {
  session: AdminSessionItem;
  onRevoke: () => void;
  isRevoking: boolean;
}) {
  const { t } = useTranslation("admin");
  const { label, os } = parseUserAgent(session.userAgent);
  const device = label ?? t("userDetail.sessions.unknownDevice");

  return (
    <li className="flex items-center gap-4 py-3">
      <div className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
        <DeviceIcon os={os} />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium">{device}</p>
        <p className="text-muted-foreground text-xs">
          {session.ipAddress && (
            <>
              {t("userDetail.sessions.ip")} {session.ipAddress} ·{" "}
            </>
          )}
          {t("userDetail.sessions.lastSeen")} {dayjs(session.lastSeenAt).format("YYYY-MM-DD HH:mm")}
        </p>
        <p className="text-muted-foreground/60 text-xs">
          {t("userDetail.sessions.createdAt")} {dayjs(session.createdAt).format("YYYY-MM-DD HH:mm")} ·{" "}
          {t("userDetail.sessions.expiresAt")} {dayjs(session.expiresAt).format("YYYY-MM-DD HH:mm")}
        </p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onRevoke}
        disabled={isRevoking}
        className="text-muted-foreground hover:text-destructive shrink-0"
      >
        {isRevoking ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("userDetail.sessions.revoke")}
      </Button>
    </li>
  );
}
