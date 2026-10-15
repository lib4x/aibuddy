import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { useRbacCatalog, useRoles } from "@aibuddy/web-admin/hooks/use-rbac";

import { PermissionBindings } from "./permission-bindings";

export function PermissionsTab() {
  const { t } = useTranslation("rbac");
  const catalog = useRbacCatalog();
  const roles = useRoles();
  const [search, setSearch] = useState("");
  if (catalog.isPending || roles.isPending)
    return (
      <p className="p-6" role="status">
        {t("status.loading")}
      </p>
    );
  if (catalog.isError || roles.isError)
    return (
      <div className="p-6" role="alert">
        {t("status.failed")}{" "}
        <Button
          variant="outline"
          onClick={() => {
            void catalog.refetch();
            void roles.refetch();
          }}
        >
          {t("actions.retry")}
        </Button>
      </div>
    );
  const query = search.trim().toLowerCase();
  const groups = catalog.data
    .map((g) => ({
      ...g,
      permissions: g.permissions.filter((p) =>
        [t(`catalog.${g.id}`, g.name), t(`capability.${p.key.replaceAll(":", "_")}`, p.name), p.key, p.description]
          .join(" ")
          .toLowerCase()
          .includes(query),
      ),
    }))
    .filter((g) => g.permissions.length);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div>
          <h2 className="text-base font-semibold">{t("tabs.permissions")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("perms.systemNote")}</p>
        </div>
        <Input
          aria-label={t("perms.search")}
          placeholder={t("perms.search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
        />
        {groups.length === 0 && <p className="text-muted-foreground py-8 text-center">{t("status.noResults")}</p>}
        {groups.map((group) => (
          <section key={group.id} className="overflow-hidden rounded-lg border">
            <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <h3 className="font-medium">{t(`catalog.${group.id}`, group.name)}</h3>
              <span className="text-muted-foreground font-mono text-xs">{group.route}</span>
            </div>
            {group.permissions.map((permission) => {
              const associated = roles.data.filter((r) => r.permissionIds.includes(permission.key));
              return (
                <div
                  key={permission.key}
                  className="grid gap-2 border-b px-4 py-3 last:border-0 sm:grid-cols-[1fr_1fr]"
                >
                  <div>
                    <p className="text-sm font-medium">
                      {t(`capability.${permission.key.replaceAll(":", "_")}`, permission.name)}
                    </p>
                    <code className="text-muted-foreground text-xs">{permission.key}</code>
                  </div>
                  <div className="text-muted-foreground text-xs">
                    <p>{t("perms.usedBy", { count: associated.length })}</p>
                    <p className="mt-1">{associated.map((r) => r.name).join("、") || "—"}</p>
                  </div>
                  <details className="sm:col-span-2">
                    <summary className="cursor-pointer text-xs">{t("bindings.details")}</summary>
                    <div className="mt-3">
                      <PermissionBindings permission={permission.key} />
                    </div>
                  </details>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
