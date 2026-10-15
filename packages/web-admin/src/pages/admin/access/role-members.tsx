import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Role } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAdminUsers } from "@aibuddy/web-admin/hooks/use-admin-users";

export function RoleMembers({ role }: { role: Role }) {
  const { t } = useTranslation("rbac");
  const { Link } = useRouter();
  const [page, setPage] = useState(1);
  const users = useAdminUsers({ role: role.id, page, pageSize: 20 });
  if (users.isPending) return <p role="status">{t("status.loading")}</p>;
  if (users.isError)
    return (
      <div role="alert">
        {t("status.failed")} <Button onClick={() => void users.refetch()}>{t("actions.retry")}</Button>
      </div>
    );
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">{t("roles.membersHint")}</p>
      {users.data.items.length === 0 && <p>{t("roles.noMembers")}</p>}
      {users.data.items.map((user) => (
        <Link
          key={user.id}
          to={`/admin/users/${user.id}`}
          className="hover:bg-accent flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
        >
          <span>{user.name || user.email}</span>
          <span className="text-muted-foreground">{user.email}</span>
        </Link>
      ))}
      <div className="flex items-center justify-end gap-3">
        <Button variant="outline" disabled={page <= 1 || users.isFetching} onClick={() => setPage(page - 1)}>
          {t("actions.previous")}
        </Button>
        <span className="text-xs">
          {page} / {Math.max(1, Math.ceil(users.data.total / 20))}
        </span>
        <Button
          variant="outline"
          disabled={page * 20 >= users.data.total || users.isFetching}
          onClick={() => setPage(page + 1)}
        >
          {t("actions.next")}
        </Button>
      </div>
    </div>
  );
}
