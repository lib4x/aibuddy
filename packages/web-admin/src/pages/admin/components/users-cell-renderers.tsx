import type { Row } from "@tanstack/react-table";
import dayjs from "dayjs";
import { Check, Circle, Shield, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { Avatar, AvatarFallback, AvatarImage } from "@aibuddy/app/components/ui/avatar";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

const ROLE_COLORS: Record<string, string> = {
  admin: "border-border bg-transparent text-foreground",
  user: "bg-muted text-muted-foreground",
};

const TIER_COLORS: Record<string, string> = {
  free: "bg-muted text-muted-foreground",
  lite: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  pro: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  ultra: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
};

function prettyEnum(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// ── Shared badges ───────────────────────────────────────────────

export function RoleBadge({ role }: { role: string }) {
  const { t } = useTranslation("admin");
  return (
    <Badge variant="secondary" className={ROLE_COLORS[role] ?? ""}>
      {role === "admin" && <Shield className="size-3" aria-hidden="true" />}
      {role === "admin" ? t("users.roleAdmin") : role === "user" ? t("users.roleUser") : prettyEnum(role)}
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
  const { name, avatar, username, email } = row.original;
  const displayName = name || username || email.split("@")[0];
  return (
    <div className="flex min-w-0 items-center gap-3 py-0.5">
      <Avatar>
        {avatar && <AvatarImage src={avatar} alt="" />}
        <AvatarFallback>{displayName.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium" title={displayName}>
          {displayName}
        </p>
        <p className="text-muted-foreground mt-0.5 truncate text-xs" title={email}>
          {email}
        </p>
      </div>
    </div>
  );
}

export function VerificationCell({ row }: { row: Row<AdminUserItem> }) {
  const { t } = useTranslation("admin");
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
      {row.original.isVerified ? (
        <Check className="size-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
      ) : (
        <Circle className="size-3" aria-hidden="true" />
      )}
      {t(row.original.isVerified ? "users.verified" : "users.unverified")}
    </span>
  );
}

export function EmailCell({ row }: { row: Row<AdminUserItem> }) {
  return <p className="text-muted-foreground min-w-0 truncate text-sm">{row.original.email}</p>;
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

export function TierCell({ row }: { row: Row<AdminUserItem> }) {
  return <TierBadge tier={row.original.tier} />;
}

export function AuthProviderCell({ row }: { row: Row<AdminUserItem> }) {
  const provider = row.original.authProvider;
  if (!provider) return <span className="text-muted-foreground text-sm">—</span>;
  return <span className="text-sm">{prettyEnum(provider)}</span>;
}

export function TaskCountCell({ row }: { row: Row<AdminUserItem> }) {
  const { i18n } = useTranslation("admin");
  const count = row.original.taskCount;
  return (
    <span className="block text-right text-sm tabular-nums">
      {count > 0 ? count.toLocaleString(i18n.language) : <span className="text-muted-foreground">0</span>}
    </span>
  );
}

export function CreatedAtCell({ row }: { row: Row<AdminUserItem> }) {
  const val = row.original.createdAt;
  return (
    <span className="text-muted-foreground text-xs tabular-nums" title={dayjs(val).format("YYYY-MM-DD HH:mm:ss")}>
      {dayjs(val).format("YYYY-MM-DD")}
    </span>
  );
}

export function LastLoginCell({ row }: { row: Row<AdminUserItem> }) {
  const { t } = useTranslation("admin");
  const val = row.original.lastLoginAt;
  if (!val) return <span className="text-muted-foreground text-sm">{t("users.never")}</span>;
  return (
    <span className="text-muted-foreground text-xs tabular-nums" title={dayjs(val).format("YYYY-MM-DD HH:mm:ss")}>
      {dayjs(val).format("YYYY-MM-DD HH:mm")}
    </span>
  );
}

export function ActionsCell({ row }: { row: Row<AdminUserItem> }) {
  const navigate = useNavigate();
  const { t } = useTranslation("admin");
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t("users.editUser", { name: row.original.name || row.original.email })}
      onClick={(e) => {
        e.stopPropagation();
        void navigate("/admin/users/" + row.original.id);
      }}
    >
      <SquarePen className="size-3.5" />
      {t("users.edit")}
    </Button>
  );
}
