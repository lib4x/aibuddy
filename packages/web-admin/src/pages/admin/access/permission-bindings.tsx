import { useTranslation } from "react-i18next";

import {
  ADMIN_ACTION_BINDINGS,
  ADMIN_API_BINDINGS,
  ADMIN_PAGE_BINDINGS,
  ADMIN_PERMISSION_DEPENDENCIES,
  ADMIN_RESOURCE_BINDINGS,
  expandAdminPermissions,
} from "@aibuddy/common";

/** Render the same declarations that route registration, guards and controls consume. */
export function PermissionBindings({ permission }: { permission: string }) {
  const { t } = useTranslation("rbac");
  const dependencies = ADMIN_PERMISSION_DEPENDENCIES[permission] ?? [];
  const resources = Object.values(ADMIN_RESOURCE_BINDINGS).filter((rule) => rule.permission === permission);
  const actions = Object.entries(ADMIN_ACTION_BINDINGS).filter(([, a]) => a.permission === permission);
  const pages = [
    ...new Set([
      ...Object.entries(ADMIN_PAGE_BINDINGS)
        .filter(([, p]) => p.permissions.includes(permission))
        .map(([path]) => path),
      ...actions.map(([, action]) => action.page),
    ]),
  ];
  const apis = Object.values(ADMIN_API_BINDINGS).filter(
    (a) => !("retired" in a) && (a.permissions as string[]).includes(permission),
  );
  return (
    <section className="card space-y-4 p-4" aria-label={t("bindings.title")}>
      <div>
        <h3 className="text-sm font-medium">{t("bindings.title")}</h3>
        <code className="text-muted-foreground text-xs">{permission}</code>
      </div>
      {["users:write", "tasks:manage"].includes(permission) && (
        <p className="text-muted-foreground text-xs">{t("bindings.legacy")}</p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-medium">{t("bindings.pages")}</h4>
          {pages.map((path) => (
            <code className="block text-xs break-all" key={path}>
              {path}
            </code>
          ))}
          {!pages.length && <span className="text-muted-foreground text-xs">{t("bindings.none")}</span>}
          <p className="text-muted-foreground mt-2 text-xs">{t("bindings.pageInherited")}</p>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium">{t("bindings.actions")}</h4>
          {actions.map(([id, action]) => (
            <div key={id} className="mb-2 text-xs">
              {t(`action.${id.replaceAll(".", "_")}`, id)}
              <code className="text-muted-foreground block">
                {"fields" in action ? action.fields.join(", ") : action.page}
              </code>
            </div>
          ))}
          {!actions.length && <span className="text-muted-foreground text-xs">{t("bindings.none")}</span>}
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium">{t("bindings.apis")}</h4>
          {apis.map((api) => (
            <code className="mb-1 block text-xs break-all" key={api.method + api.path}>
              {api.method} /api/admin{api.path}
            </code>
          ))}
          {resources.map((resource) => (
            <div key={resource.path} className="mt-2 text-xs">
              <code>{resource.path}</code>
              <p className="text-muted-foreground">{t("bindings.systemScope")}</p>
            </div>
          ))}
          {!apis.length && !resources.length && (
            <span className="text-muted-foreground text-xs">{t("bindings.none")}</span>
          )}
          <p className="text-muted-foreground mt-2 text-xs">{t("bindings.apiNote")}</p>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium">{t("bindings.dependencies")}</h4>
          {dependencies.map((key) => (
            <p key={key} className="mb-2 text-xs">
              {t(`capability.${key.replaceAll(":", "_")}`, key)}
              <code className="text-muted-foreground block">{key}</code>
            </p>
          ))}
          {!dependencies.length && <span className="text-muted-foreground text-xs">{t("bindings.none")}</span>}
        </div>
      </div>
    </section>
  );
}

export function RoleAccessPreview({ keys, admin }: { keys: string[]; admin: boolean }) {
  const { t } = useTranslation("rbac");
  const grants = expandAdminPermissions(admin ? ["*:*"] : keys);
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">{t(admin ? "bindings.adminPreview" : "bindings.scope")}</p>
      <section className="card p-4">
        <h3 className="mb-3 text-sm font-medium">{t("bindings.menu")}</h3>
        {Object.entries(ADMIN_PAGE_BINDINGS)
          .filter(([, rule]) => admin || rule.permissions.some((key) => grants.includes(key)))
          .map(([path]) => (
            <code className="mb-1 block text-xs break-all" key={path}>
              {path}
            </code>
          ))}
      </section>
      <section className="card p-4">
        <h3 className="mb-3 text-sm font-medium">{t("bindings.buttons")}</h3>
        {Object.entries(ADMIN_ACTION_BINDINGS)
          .filter(([, action]) => admin || grants.includes(action.permission))
          .map(([id, action]) => (
            <p className="mb-2 text-sm" key={id}>
              {t(`action.${id.replaceAll(".", "_")}`, id)}
              <code className="text-muted-foreground ml-2 text-xs">{action.page}</code>
            </p>
          ))}
      </section>
    </div>
  );
}
