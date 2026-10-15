import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { Laptop, LogOut, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Pagination } from "@aibuddy/app/components/pagination";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import type { AdminSessionItem } from "@aibuddy/web-admin/contracts/admin.contract";
import {
  useAdminRevokeAllUserSessions,
  useAdminRevokeUserSession,
  useAdminUserSessions,
} from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

const BROWSER_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/Edg(?:e|A|iOS)?\//, "Edge"],
  [/OPR\//, "Opera"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Safari\//, "Safari"],
];
const OS_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/iPhone|iPad|iPod|iOS/, "iOS"],
  [/Android/, "Android"],
  [/Windows NT/, "Windows"],
  [/Mac OS X/, "macOS"],
  [/Linux/, "Linux"],
];

function parseUserAgent(ua: string | null) {
  return {
    browser: BROWSER_PATTERNS.find(([pattern]) => pattern.test(ua ?? ""))?.[1] ?? null,
    os: OS_PATTERNS.find(([pattern]) => pattern.test(ua ?? ""))?.[1] ?? null,
  };
}

function DeviceIcon({ os }: { os: string | null }) {
  if (os === "iOS" || os === "Android") return <Smartphone className="size-4" aria-hidden="true" />;
  if (os) return <Laptop className="size-4" aria-hidden="true" />;
  return <Monitor className="size-4" aria-hidden="true" />;
}

type RevokeTarget = { kind: "single"; session: AdminSessionItem } | { kind: "all" };

export function SessionsPanel({ userId }: { userId: string }) {
  const canRevoke = useAdminAction("users.sessions.revoke");
  const { t } = useTranslation("admin");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const { data, isLoading, isFetching, error, refetch } = useAdminUserSessions(userId, page, pageSize);
  const revoke = useAdminRevokeUserSession();
  const revokeAll = useAdminRevokeAllUserSessions();
  const [target, setTarget] = useState<RevokeTarget | null>(null);
  const [completed, setCompleted] = useState(false);
  const sessions = data?.items ?? [];
  const total = data?.total ?? 0;
  const pending = revoke.isPending || revokeAll.isPending;
  const mutationError = revoke.isError || revokeAll.isError;

  useEffect(() => {
    if (data && !isFetching && !error) {
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > lastPage) setPage(lastPage);
    }
  }, [data, isFetching, error, page, pageSize]);

  const openConfirmation = (next: RevokeTarget) => {
    if (pending || isFetching) return;
    revoke.reset();
    revokeAll.reset();
    setCompleted(false);
    setTarget(next);
  };
  const confirmRevoke = () => {
    if (!target || pending) return;
    const onSuccess = () => {
      setTarget(null);
      setCompleted(true);
      if (target.kind === "all") setPage(1);
      else if (sessions.length === 1 && page > 1) setPage(page - 1);
    };
    if (target.kind === "all") revokeAll.mutate(userId, { onSuccess });
    else revoke.mutate({ id: userId, sessionId: target.session.id }, { onSuccess });
  };
  const selectedDevice = target?.kind === "single" ? parseUserAgent(target.session.userAgent) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs leading-relaxed">{t("userDetail.sessions.description")}</p>
        <Button
          variant="outline"
          size="sm"
          disabled={!canRevoke || pending || isFetching || Boolean(error) || total === 0}
          onClick={() => openConfirmation({ kind: "all" })}
        >
          <LogOut className="size-3.5" />
          {t("userDetail.sessions.revokeAll")}
        </Button>
      </div>
      {completed && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("userDetail.sessions.revoked")}
        </p>
      )}
      <div className="card overflow-hidden rounded-xl" aria-busy={isFetching}>
        {error ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10">
            <p className="text-sm">{t("userDetail.sessions.loadError")}</p>
            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
              <RefreshCw className="size-3.5" />
              {t("users.retry")}
            </Button>
          </div>
        ) : isLoading ? (
          <div role="status" aria-label={t("userDetail.loading")} className="divide-border/60 divide-y">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-4 px-5 py-5">
                <Skeleton className="size-9 shrink-0" />
                <Skeleton className="h-10 w-48" />
                <Skeleton className="ml-auto h-8 w-20" />
              </div>
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12">
            <Monitor className="text-muted-foreground size-6" aria-hidden="true" />
            <p className="text-muted-foreground text-sm">{t("userDetail.sessions.empty")}</p>
          </div>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="bg-muted text-muted-foreground border-border/60 hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-5 border-b px-5 py-3 text-xs font-medium lg:grid"
            >
              <span>{t("userDetail.sessions.device")}</span>
              <span>{t("userDetail.sessions.ip")}</span>
              <span>{t("userDetail.sessions.lastSeen")}</span>
              <span>{t("userDetail.sessions.expiresAt")}</span>
              <span className="w-20 text-right">{t("users.columnActions")}</span>
            </div>
            <ul className="divide-border/60 divide-y" aria-label={t("userDetail.sessions.title")}>
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  disabled={!canRevoke || pending || isFetching}
                  onRevoke={() => openConfirmation({ kind: "single", session })}
                />
              ))}
            </ul>
          </>
        )}
        {!error && data && total > 0 && (
          <div className="border-border/60 border-t px-5 py-3">
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              disabled={!canRevoke || pending || isFetching}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </div>
        )}
      </div>
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t(target?.kind === "all" ? "userDetail.sessions.confirmRevokeAll" : "userDetail.sessions.confirmRevoke")}
            </DialogTitle>
            <DialogDescription>
              {t(target?.kind === "all" ? "userDetail.sessions.revokeAllHint" : "userDetail.sessions.revokeHint")}
            </DialogDescription>
          </DialogHeader>
          {target?.kind === "single" && (
            <div className="bg-muted space-y-1 rounded-md p-3 text-sm">
              <p>
                {[selectedDevice?.browser, selectedDevice?.os].filter(Boolean).join(" · ") ||
                  t("userDetail.sessions.unknownDevice")}
              </p>
              <p className="text-muted-foreground font-mono text-xs break-all">{target.session.ipAddress ?? "—"}</p>
              <p className="text-muted-foreground text-xs">
                {t("userDetail.sessions.createdAt")} · {dayjs(target.session.createdAt).format("YYYY-MM-DD HH:mm")}
              </p>
            </div>
          )}
          {mutationError && (
            <p role="alert" className="text-destructive text-xs">
              {t("userDetail.sessions.revokeError")}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setTarget(null)}>
              {t("actions.cancel")}
            </Button>
            <SaveButton
              icon={LogOut}
              pending={pending}
              onClick={confirmRevoke}
              label={t(target?.kind === "all" ? "userDetail.sessions.revokeAll" : "userDetail.sessions.revoke")}
              className="bg-destructive hover:bg-destructive/90 text-white"
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SessionRow({
  session,
  onRevoke,
  disabled,
}: {
  session: AdminSessionItem;
  onRevoke: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("admin");
  const { browser, os } = parseUserAgent(session.userAgent);
  return (
    <li className="hover:bg-muted/30 grid grid-cols-2 items-center gap-x-5 gap-y-3 px-5 py-4 transition-colors lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
      <div className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
        <div className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-md">
          <DeviceIcon os={os} />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{browser ?? os ?? t("userDetail.sessions.unknownDevice")}</p>
          {browser && os && <p className="text-muted-foreground mt-0.5 text-xs">{os}</p>}
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-muted-foreground mb-1 text-xs lg:sr-only">{t("userDetail.sessions.ip")}</p>
        <p className="truncate font-mono text-xs" title={session.ipAddress ?? undefined}>
          {session.ipAddress || "—"}
        </p>
      </div>
      <div>
        <p className="text-muted-foreground mb-1 text-xs lg:sr-only">{t("userDetail.sessions.lastSeen")}</p>
        <p className="text-xs tabular-nums" title={dayjs(session.lastSeenAt).format("YYYY-MM-DD HH:mm:ss")}>
          {dayjs(session.lastSeenAt).format("YYYY-MM-DD HH:mm")}
        </p>
      </div>
      <div>
        <p className="text-muted-foreground mb-1 text-xs lg:sr-only">{t("userDetail.sessions.expiresAt")}</p>
        <p
          className="text-muted-foreground text-xs tabular-nums"
          title={dayjs(session.expiresAt).format("YYYY-MM-DD HH:mm:ss")}
        >
          {dayjs(session.expiresAt).format("YYYY-MM-DD HH:mm")}
        </p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="w-20 justify-self-end"
        disabled={disabled}
        onClick={onRevoke}
        aria-label={t("userDetail.sessions.revokeDevice", {
          device:
            [browser, os, session.ipAddress].filter(Boolean).join(" · ") || t("userDetail.sessions.unknownDevice"),
        })}
      >
        <LogOut className="size-3.5" />
        {t("userDetail.sessions.revoke")}
      </Button>
    </li>
  );
}
