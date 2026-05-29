import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { AdminUserItem } from "@/contracts/admin.contract";

import { RoleBadge, TierBadge, VerifiedBadge } from "../users-cell-renderers";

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
      // Clipboard permission denied — silent fallback (label remains "copy" icon).
    }
  };

  return (
    <div className="bg-card border-border flex items-start gap-5 rounded-xl border p-6">
      <Avatar size="lg" className="size-16 shrink-0">
        {user.avatar && <AvatarImage src={user.avatar} alt={displayName} />}
        <AvatarFallback className="text-lg">{displayName.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-xl font-semibold">{displayName}</h1>
          {user.roles.map((role) => (
            <RoleBadge key={role} role={role} />
          ))}
          <TierBadge tier={user.tier} />
          <VerifiedBadge isVerified={user.isVerified} />
        </div>

        <div className="text-muted-foreground space-y-1 text-sm">
          <p className="truncate">{user.email}</p>
          {user.username && <p className="truncate">@{user.username}</p>}
        </div>

        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span>{t("userDetail.joined", { date: dayjs(user.createdAt).format("YYYY-MM-DD") })}</span>
          <span>·</span>
          <span>
            {user.lastLoginAt
              ? t("userDetail.lastSeen", { date: dayjs(user.lastLoginAt).format("YYYY-MM-DD HH:mm") })
              : t("userDetail.neverSeen")}
          </span>
          <span>·</span>
          <span className="flex items-center gap-1.5">
            <span className="font-mono">{user.id.slice(0, 8)}…</span>
            <Button variant="ghost" size="icon-sm" className="size-5" onClick={() => void copyId()}>
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}
