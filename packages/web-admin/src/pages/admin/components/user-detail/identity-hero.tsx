import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback, AvatarImage } from "@aibuddy/app/components/ui/avatar";
import { Button } from "@aibuddy/app/components/ui/button";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

import { RoleBadge, TierBadge, VerifiedBadge } from "../users-cell-renderers";

dayjs.extend(relativeTime);

export function IdentityHero({ user }: { user: AdminUserItem }) {
  const { t } = useTranslation("admin");
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const displayName = user.name || user.username || user.email.split("@")[0];

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(user.id);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard permission denied
    }
  };

  const lastActive = user.lastLoginAt ? dayjs(user.lastLoginAt).fromNow() : null;

  return (
    <div className="flex items-start gap-3 py-2">
      <Avatar size="lg">
        {user.avatar && <AvatarImage src={user.avatar} alt={displayName} />}
        <AvatarFallback>{displayName.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>

      <div className="min-w-0 flex-1">
        {/* Name + badges */}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="max-w-full truncate text-lg font-semibold tracking-tight" title={displayName}>
            {displayName}
          </h1>
          {user.roles.map((role) => (
            <RoleBadge key={role} role={role} />
          ))}
          <TierBadge tier={user.tier} />
          <VerifiedBadge isVerified={user.isVerified} />
        </div>

        {/* Email · username */}
        <div className="text-muted-foreground mt-1 flex min-w-0 items-center gap-x-2 text-xs">
          <span className="truncate" title={user.email}>
            {user.email}
          </span>
          {user.username && (
            <>
              <span className="text-border">·</span>
              <span className="truncate" title={user.username}>
                @{user.username}
              </span>
            </>
          )}
        </div>

        {/* Stats strip */}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <StatItem value={user.taskCount} label={t("userDetail.statTasks")} />
          <StatItem value={dayjs(user.createdAt).format("MMM D, YYYY")} label={t("userDetail.statJoined")} />
          {lastActive ? (
            <StatItem value={lastActive} label={t("userDetail.statLastActive")} />
          ) : (
            <StatItem value={t("userDetail.neverSeen")} label={t("userDetail.statLastActive")} />
          )}
          <span className="text-muted-foreground/50 flex items-center gap-1.5 text-xs">
            <span className="font-mono">{user.id.slice(0, 8)}…</span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-5"
              aria-label={t(copied ? "userDetail.copied" : "userDetail.copyId")}
              title={t("userDetail.copyId")}
              onClick={() => void copyId()}
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}

function StatItem({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="text-xs font-medium tabular-nums">{value}</span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}
