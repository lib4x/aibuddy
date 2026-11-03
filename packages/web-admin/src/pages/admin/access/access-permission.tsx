import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Braces,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Info,
  LockKeyhole,
  MousePointer2,
  PanelTop,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { ADMIN_SENSITIVE_PERMISSIONS, expandAdminPermissions } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@aibuddy/app/components/ui/collapsible";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { Empty, Modal, useAccessData, useAccessText } from "./access-ui";
import { computePermissionBindings, computeRolesWithPermission } from "./permission-model";

export function PermissionDetail({
  permissionKey,
  onClose,
  initialSection,
  roleContext,
}: {
  permissionKey: string;
  onClose: () => void;
  initialSection?: "roles";
  roleContext?: { name: string; granted: boolean; change?: "add" | "remove" };
}) {
  const presentRole = useRolePresentation(),
    { catalog, roles, draft } = useAccessData(),
    text = useAccessText(),
    { t } = useTranslation("rbac"),
    { navigate } = useRouter();
  const roleSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (initialSection === "roles" && !roles.isLoading && !catalog.isLoading)
      roleSection.current?.scrollIntoView({ block: "nearest" });
  }, [initialSection, roles.isLoading, catalog.isLoading]);
  const [history, setHistory] = useState([permissionKey]);
  const [technical, setTechnical] = useState(false);
  const [showRoles, setShowRoles] = useState(initialSection === "roles");
  useEffect(() => {
    setHistory([permissionKey]);
    setTechnical(false);
    setShowRoles(initialSection === "roles");
  }, [permissionKey, initialSection]);
  const key = history[history.length - 1]!;
  const groups = catalog.data ?? [],
    permissions = groups.flatMap((group) => group.permissions),
    permission = permissions.find((permission) => permission.key === key);
  const name = (id: string) =>
    t(`capability.${id.replaceAll(":", "_")}`, permissions.find((permission) => permission.key === id)?.name ?? id);
  const bindings = computePermissionBindings(key);
  const sensitive = ADMIN_SENSITIVE_PERMISSIONS.includes(key);
  const prerequisites = expandAdminPermissions([key]).filter((id) => id !== key);
  const visit = (id: string) => {
    setHistory((previous) => [...previous, id]);
    setTechnical(false);
    setShowRoles(false);
  };
  const copy = (value: string) => {
    void navigator.clipboard
      .writeText(value)
      .then(() => toast.success(text("catalogView.copied")))
      .catch(() => toast.error(text("catalogView.copyFailed")));
  };
  const related = computeRolesWithPermission(roles.data ?? [], key);
  const draftChanges = [
    ...(draft.data?.draft.rolePermissions?.grant ?? [])
      .filter((change) => change.permissionId === key)
      .map((change) => ({ ...change, type: "draftAdd" })),
    ...(draft.data?.draft.rolePermissions?.revoke ?? [])
      .filter((change) => change.permissionId === key)
      .map((change) => ({ ...change, type: "draftRemove" })),
  ];
  return (
    <Modal
      wide
      className="sm:max-w-[760px] [&>[data-slot=dialog-footer]]:py-2 [&>[data-slot=dialog-header]]:gap-0 [&>[data-slot=dialog-header]]:py-4"
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          {name(key)}
          {sensitive && (
            <Badge
              variant="secondary"
              className="bg-[var(--token-warning)]/10 text-[10px] text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"
            >
              <ShieldAlert className="size-3" />
              {text("catalogView.sensitive")}
            </Badge>
          )}
          {permission && (
            <span className="text-muted-foreground border-l pl-2.5 text-xs font-normal">
              {t(
                `catalog.${permission.groupId}`,
                groups.find((group) => group.id === permission.groupId)?.name ?? permission.groupId,
              )}
            </span>
          )}
        </span>
      }
      onClose={onClose}
      memory={`capability-detail:${key}`}
      footer={
        <>
          {history.length > 1 && (
            <Button variant="ghost" className="mr-auto" size="sm" onClick={() => setHistory(history.slice(0, -1))}>
              <ArrowLeft className="size-3.5" />
              {text("back")}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onClose}>
            {text("close")}
          </Button>
        </>
      }
    >
      {catalog.isLoading || catalog.error ? (
        <Empty loading={catalog.isLoading} error={catalog.error} retry={() => void catalog.refetch()} />
      ) : !permission ? (
        <Empty />
      ) : (
        <div className="space-y-4 text-xs" data-testid="permission-overview">
          {roleContext && key === permissionKey && (
            <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-[11px]">
              <span>{roleContext.name}</span>
              <Badge variant="secondary" className="text-[10px]">
                {text(
                  roleContext.change === "add"
                    ? "draftAdd"
                    : roleContext.change === "remove"
                      ? "draftRemove"
                      : roleContext.granted
                        ? "permissionOverview.granted"
                        : "permissionOverview.notGranted",
                )}
              </Badge>
            </div>
          )}
          <p className="text-sm leading-relaxed">
            {t(
              `capabilityDescription.${key.replaceAll(":", "_")}`,
              permission.description ?? text("registeredCapability"),
            )}
          </p>
          {["users:sessions:revoke", "users:roles:assign"].includes(key) && (
            <aside className="flex items-start gap-2 rounded-md bg-[var(--token-warning)]/10 px-3 py-2.5 text-xs text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p>
                {text(
                  key === "users:sessions:revoke"
                    ? "permissionOverview.sessionConsequence"
                    : "permissionOverview.roleConsequence",
                )}
              </p>
            </aside>
          )}
          {prerequisites.length > 0 && (
            <section>
              <h3 className="text-muted-foreground mb-2 text-[11px] font-normal">
                {text("permissionOverview.alsoRequires")}
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {prerequisites.map((id) => (
                  <Button
                    key={id}
                    variant="secondary"
                    size="sm"
                    className="h-auto max-w-full gap-1 px-2 py-1 text-[11px] whitespace-normal"
                    onClick={() => visit(id)}
                  >
                    {name(id)}
                    <ArrowUpRight className="size-3 shrink-0" />
                  </Button>
                ))}
              </div>
            </section>
          )}
          <section ref={roleSection}>
            <Collapsible open={showRoles} onOpenChange={setShowRoles}>
              <CollapsibleTrigger
                className="group flex w-full items-center justify-between gap-2 py-1 text-left text-xs"
                data-testid="permission-roles-trigger"
              >
                <span>
                  {text("rolesWithPermission")}
                  {!roles.isLoading && !roles.error && (
                    <span className="text-muted-foreground ml-2">{related.length}</span>
                  )}
                </span>
                <ChevronDown className="text-muted-foreground size-3.5 shrink-0 group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                {roles.isLoading || roles.error ? (
                  <Empty loading={roles.isLoading} error={roles.error} retry={() => void roles.refetch()} />
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {related.map(({ role, inherited }) => {
                      const display = presentRole(role);
                      return (
                        <div
                          key={role.id}
                          className="bg-muted/20 hover:bg-muted/30 flex min-w-0 items-center gap-2 rounded-md px-2.5 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <h4 className="flex items-center gap-1.5 font-medium break-words">
                              {display.name}
                              {role.isSystem && <LockKeyhole className="size-3" />}
                            </h4>
                            <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                              {text("catalogView.members", { count: role.userCount })}
                            </p>
                            {inherited && (
                              <p className="text-muted-foreground mt-1 text-xs">{text("catalogView.inherited")}</p>
                            )}
                          </div>
                          <Button
                            variant="link"
                            size="sm"
                            className="h-7 shrink-0 px-0 text-[11px]"
                            onClick={() => {
                              onClose();
                              navigate(
                                `/admin/access/roles?role=${encodeURIComponent(role.id)}&permission=${encodeURIComponent(key)}`,
                              );
                            }}
                          >
                            {text("catalogView.viewRole")}
                            <ChevronRight className="size-3.5" />
                          </Button>
                        </div>
                      );
                    })}
                    {!related.length && <p className="text-muted-foreground py-3">{text("catalogView.noRoles")}</p>}
                  </div>
                )}
                {draftChanges.length > 0 && (
                  <div className="bg-muted/30 mt-3 space-y-2 rounded-md p-3">
                    <p className="text-muted-foreground leading-relaxed">{text("catalogView.draftHelp")}</p>
                    {draftChanges.map((change) => (
                      <p key={`${change.type}:${change.roleId}`} className="text-[11px]">
                        {text(change.type)} ·{" "}
                        {
                          presentRole(
                            roles.data?.find((role) => role.id === change.roleId) ??
                              draft.data?.draft.createdRoles?.find((role) => role.id === change.roleId) ?? {
                                id: change.roleId,
                                name: change.roleId,
                              },
                          ).name
                        }
                      </p>
                    ))}
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>
          </section>
          {(bindings.apis.length > 0 || bindings.resources.length > 0) && (
            <section data-testid="permission-api-bindings">
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium">
                <Braces className="text-muted-foreground size-3.5" />
                {text("permissionOverview.apiEndpoints")}
                <span className="text-muted-foreground ml-1 text-[11px] font-normal tabular-nums">
                  {bindings.apis.length + bindings.resources.length}
                </span>
              </h3>
              <div className="bg-muted/30 space-y-1 rounded-md p-2">
                {[
                  ...bindings.apis.map((api) => ({ method: api.method as string, path: `/api/admin${api.path}` })),
                  ...bindings.resources.map((resource) => ({ method: "", path: resource.path })),
                ].map(({ method, path }) => (
                  <div key={`${method}:${path}`} className="flex min-w-0 items-start gap-2 rounded-sm px-1 py-1">
                    {method && (
                      <Badge
                        variant="secondary"
                        className={`mt-0.5 w-14 shrink-0 justify-center rounded-sm px-1 py-0.5 font-mono text-[10px] ${method === "DELETE" ? "bg-destructive/10 text-destructive" : method === "GET" ? "bg-[var(--token-success)]/10 text-[var(--token-success-dark)] dark:text-[var(--token-success)]" : "bg-primary/10 text-primary"}`}
                      >
                        {method}
                      </Badge>
                    )}
                    <div className="flex min-w-0 items-start gap-1.5">
                      <code className="min-w-0 py-0.5 text-[11px] leading-relaxed break-all">{path}</code>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-foreground size-6 shrink-0"
                        aria-label={`${text("catalogView.copy")} ${path}`}
                        onClick={() => copy(method ? `${method} ${path}` : path)}
                      >
                        <Copy className="size-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          <Collapsible open={technical} onOpenChange={setTechnical} className="border-t pt-3" key={key}>
            <CollapsibleTrigger
              className="group flex w-full items-center justify-between gap-2 text-left"
              data-testid="permission-technical-trigger"
            >
              <span className="flex flex-wrap items-center gap-2">
                <Code2 className="text-muted-foreground size-3.5" />
                <span className="font-medium">{text("permissionOverview.technical")}</span>
                <span className="text-muted-foreground text-[11px]">
                  {text("permissionOverview.pageActionCount", {
                    pages: bindings.pages.length,
                    actions: bindings.actions.length,
                    apis: bindings.apis.length,
                  })}
                </span>
              </span>
              <ChevronDown className="text-muted-foreground size-3.5 shrink-0 group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-3">
              <div className="text-muted-foreground mb-3 flex items-center gap-1.5">
                <code className="min-w-0 text-[11px] break-all">{key}</code>
                <Button variant="ghost" size="icon-sm" aria-label={text("catalogView.copy")} onClick={() => copy(key)}>
                  <Copy className="size-3" />
                </Button>
              </div>
              <div className="grid items-start gap-3 sm:grid-cols-2">
                {[
                  {
                    label: "bindings.pages",
                    icon: PanelTop,
                    entries: bindings.pages.map((path) => ({ path, method: "" })),
                  },
                  {
                    label: "bindings.actions",
                    icon: MousePointer2,
                    entries: bindings.actions.map(([id, action]) => ({
                      path: `${t(`action.${id.replaceAll(".", "_")}`, id)} · ${action.page}${"fields" in action ? ` · ${action.fields.join(", ")}` : ""}`,
                      method: "",
                    })),
                  },
                ]
                  .filter((group) => group.entries.length > 0)
                  .map((group) => (
                    <section key={group.label} className="bg-muted/30 min-w-0 rounded-md px-3 py-2.5">
                      <h4 className="mb-2 flex items-center gap-1.5 text-[11px] font-medium">
                        <group.icon className="text-muted-foreground size-3.5" />
                        {t(group.label)}
                        <span className="text-muted-foreground ml-auto font-normal tabular-nums">
                          {group.entries.length}
                        </span>
                      </h4>
                      <div className="space-y-1.5">
                        {group.entries.map(({ method, path }) => (
                          <div key={`${method}:${path}`} className="flex min-w-0 items-start gap-1.5">
                            {method && (
                              <Badge
                                variant="secondary"
                                className="mt-1 shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-[9px] font-medium"
                              >
                                {method}
                              </Badge>
                            )}
                            <div className="flex min-w-0 items-start gap-1">
                              <code className="min-w-0 py-1 text-[11px] leading-relaxed break-all">{path}</code>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground hover:text-foreground size-6 shrink-0"
                                aria-label={`${text("catalogView.copy")} ${path}`}
                                onClick={() => copy(method ? `${method} ${path}` : path)}
                              >
                                <Copy className="size-3" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
              </div>
              <div className="text-muted-foreground mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed">
                <Info className="mt-0.5 size-3 shrink-0" />
                <p>
                  {t("bindings.apiNote")}
                  {bindings.resources.length > 0 && ` ${t("bindings.systemScope")}`}
                </p>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}
    </Modal>
  );
}
