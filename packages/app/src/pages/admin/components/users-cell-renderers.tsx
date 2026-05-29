import { Row } from "@tanstack/react-table";
import dayjs from "dayjs";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { AdminUserItem } from "@/contracts/admin.contract";

const ROLE_COLORS: Record<string, string> = {
  admin: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  user: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
};

const TIER_COLORS: Record<string, string> = {
  lite: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  pro: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  ultra: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300",
};

function prettyEnum(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// ── Shared badges ───────────────────────────────────────────────

export function RoleBadge({ role }: { role: string }) {
  return (
    <Badge variant="secondary" className={ROLE_COLORS[role] ?? ""}>
      {prettyEnum(role)}
    </Badge>
  );
}

export function TierBadge({ tier }: { tier: string }) {
  return (
    <Badge variant="secondary" className={TIER_COLORS[tier] ?? ""}>
      {prettyEnum(tier)}
    </Badge>
  );
}

export function VerifiedBadge({ isVerified }: { isVerified: boolean }) {
  const { t } = useTranslation("admin");
  return isVerified ? (
    <Badge variant="secondary" className="bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
      {t("users.verified")}
    </Badge>
  ) : (
    <Badge variant="secondary" className="bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
      {t("users.unverified")}
    </Badge>
  );
}

// ── Cell Components ─────────────────────────────────────────────

export function UserCell({ row }: { row: Row<AdminUserItem> }) {
  const { name, email, avatar, username } = row.original;
  const displayName = name || username || email.split("@")[0];
  const isSelected = row.getIsSelected();

  return (
    <div className="flex items-center gap-3">
      <button type="button" className="shrink-0 focus:outline-none" onClick={() => row.toggleSelected(!isSelected)}>
        {isSelected ? (
          <div className="bg-primary flex size-6 items-center justify-center rounded-full">
            <Check className="text-primary-foreground size-3" />
          </div>
        ) : (
          <Avatar
            size="sm"
            className="border-muted-foreground/30 hover:border-foreground/50 border-2 border-dashed transition-colors"
          >
            {avatar && <AvatarImage src={avatar} alt={displayName} />}
            <AvatarFallback>{displayName.slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
        )}
      </button>
      <div className="min-w-0">
        <p className="truncate font-medium">{displayName}</p>
        <p className="text-muted-foreground truncate text-xs">{email}</p>
      </div>
    </div>
  );
}

export function RolesCell({ row }: { row: Row<AdminUserItem> }) {
  return (
    <div className="flex flex-wrap gap-1">
      {row.original.roles.map((role) => (
        <RoleBadge key={role} role={role} />
      ))}
    </div>
  );
}

export function StatusCell({ row }: { row: Row<AdminUserItem> }) {
  return (
    <div className="flex flex-wrap gap-1">
      <VerifiedBadge isVerified={row.original.isVerified} />
    </div>
  );
}

export function TierCell({ row }: { row: Row<AdminUserItem> }) {
  return <TierBadge tier={row.original.tier} />;
}

export function CreatedAtCell({ row }: { row: Row<AdminUserItem> }) {
  const val = row.original.createdAt;
  return <span className="text-sm">{dayjs(val).format("YYYY-MM-DD HH:mm")}</span>;
}

export function LastLoginCell({ row }: { row: Row<AdminUserItem> }) {
  const { t } = useTranslation("admin");
  const val = row.original.lastLoginAt;
  if (!val) return <span className="text-muted-foreground text-sm">{t("users.never")}</span>;
  return <span className="text-sm">{dayjs(val).format("YYYY-MM-DD HH:mm")}</span>;
}
