import { useState } from "react";
import dayjs from "dayjs";
import { Loader2, Monitor, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AdminSessionItem } from "@/contracts/admin.contract";
import {
  useAdminRevokeAllUserSessions,
  useAdminRevokeUserSession,
  useAdminUserSessions,
} from "@/hooks/queries/use-admin";

// Order matters: more specific UAs first (Edge contains "Chrome", iOS contains "Safari").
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
  if (!ua) return null;
  const parts = [matchFirst(ua, BROWSER_PATTERNS), matchFirst(ua, OS_PATTERNS)].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function SessionsPanel({ userId }: { userId: string }) {
  const { t } = useTranslation("admin");
  const { data: sessions = [], isLoading } = useAdminUserSessions(userId);
  const revoke = useAdminRevokeUserSession();
  const revokeAll = useAdminRevokeAllUserSessions();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const handleRevoke = (sessionId: string) => {
    setRevokingId(sessionId);
    revoke.mutate({ id: userId, sessionId }, { onSettled: () => setRevokingId(null) });
  };

  const handleRevokeAll = () => {
    if (!window.confirm(t("userDetail.sessions.confirmRevokeAll"))) return;
    revokeAll.mutate(userId);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between">
        <div>
          <CardTitle>{t("userDetail.sessions.title")}</CardTitle>
          <CardDescription>{t("userDetail.sessions.description")}</CardDescription>
        </div>
        {sessions.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleRevokeAll}
            disabled={revokeAll.isPending}
            className="text-destructive hover:text-destructive"
          >
            {revokeAll.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            {t("userDetail.sessions.revokeAll")}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="text-muted-foreground size-5 animate-spin" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">{t("userDetail.sessions.empty")}</p>
        ) : (
          <ul className="divide-border divide-y">
            {sessions.map((s) => (
              <SessionRow key={s.id} session={s} onRevoke={() => handleRevoke(s.id)} isRevoking={revokingId === s.id} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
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
  const device = parseUserAgent(session.userAgent) ?? t("userDetail.sessions.unknownDevice");

  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <div className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-full">
          <Monitor className="size-4" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium">{device}</p>
          <p className="text-muted-foreground truncate text-xs">
            {session.ipAddress ? `${t("userDetail.sessions.ip")} ${session.ipAddress} · ` : ""}
            {t("userDetail.sessions.lastSeen")} {dayjs(session.lastSeenAt).format("YYYY-MM-DD HH:mm")}
          </p>
          <p className="text-muted-foreground text-2xs">
            {t("userDetail.sessions.createdAt")} {dayjs(session.createdAt).format("YYYY-MM-DD HH:mm")} ·{" "}
            {t("userDetail.sessions.expiresAt")} {dayjs(session.expiresAt).format("YYYY-MM-DD HH:mm")}
          </p>
        </div>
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
