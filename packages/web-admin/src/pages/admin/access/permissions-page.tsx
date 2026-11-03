import { useState } from "react";
import { ChevronRight, LockKeyhole } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ADMIN_PERMISSION_DEPENDENCIES, ADMIN_SENSITIVE_PERMISSIONS } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";

import { PermissionDetail } from "./access-permission";
import {
  Choice,
  Empty,
  Footer,
  ScrollArea,
  SearchField,
  selectedClass,
  Toolbar,
  useAccessData,
  useAccessText,
  Workspace,
} from "./access-ui";
import { capabilityGridClass, capabilityGroupHeadingClass, CapabilityItem } from "./capability-item";
import { computeRolesWithPermission } from "./permission-model";
import { RbacHeaderActions } from "./rbac-layout";

const remembered = { group: "", search: "", filter: "" };
export function PermissionsPage() {
  const { catalog, roles } = useAccessData(),
    text = useAccessText(),
    { t } = useTranslation("rbac");
  const [state, setState] = useState(() => ({ ...remembered })),
    [detail, setDetail] = useState<string>(),
    [detailSection, setDetailSection] = useState<"roles">();
  function patch(value: Partial<typeof state>) {
    Object.assign(remembered, state, value);
    setState({ ...remembered });
  }
  const groups = catalog.data ?? [],
    all = groups.flatMap((group) => group.permissions);
  const group = groups.some((group) => group.id === state.group) ? state.group : "";
  const name = (key: string) =>
    t(`capability.${key.replaceAll(":", "_")}`, all.find((permission) => permission.key === key)?.name ?? key);
  const description = (key: string, fallback: string | null) =>
    t(`capabilityDescription.${key.replaceAll(":", "_")}`, fallback ?? text("registeredCapability"));
  const rows = all.filter(
    (permission) =>
      (!group || permission.groupId === group) &&
      (!state.filter || ADMIN_SENSITIVE_PERMISSIONS.includes(permission.key)) &&
      `${name(permission.key)} ${permission.name} ${permission.key} ${description(permission.key, permission.description)} ${permission.description ?? ""}`
        .toLowerCase()
        .includes(state.search.trim().toLowerCase()),
  );
  const sections = groups
    .map((item) => ({ ...item, rows: rows.filter((permission) => permission.groupId === item.id) }))
    .filter((item) => item.rows.length > 0);
  function openDetail(key: string, section?: "roles") {
    setDetailSection(section);
    setDetail(key);
  }
  return (
    <>
      <RbacHeaderActions>
        <Badge variant="secondary" className="hidden gap-1.5 text-[10px] sm:inline-flex">
          <LockKeyhole className="size-3" />
          {text("catalogView.readonly")}
        </Badge>
        <Button variant="ghost" size="sm" onClick={() => patch({ group: "", search: "", filter: "" })}>
          {text("reset")}
        </Button>
      </RbacHeaderActions>
      <Workspace>
        <div className="flex min-h-0 flex-1 flex-col" data-testid="catalog-workspace">
          <Toolbar className="border-0">
            <SearchField
              value={state.search}
              onChange={(search) => patch({ search })}
              placeholder={text("catalogView.search")}
            />
            <Choice
              value={state.filter}
              onChange={(filter) => patch({ filter })}
              label={text("catalogView.filter")}
              options={[
                { value: "", label: text("catalogView.all") },
                { value: "sensitive", label: text("catalogView.sensitiveOnly") },
              ]}
            />
          </Toolbar>
          <div className="flex h-12 shrink-0 items-center px-3">
            <ScrollArea
              memory="catalog-groups"
              orientation="horizontal"
              className="h-9 w-full flex-none"
              contentClassName="flex h-8 items-center gap-1"
              viewportClassName="h-full"
            >
              <div className="flex items-center gap-1" role="group" aria-label={text("businessGroups")}>
                {[{ id: "", name: text("all") }, ...groups].map((item) => (
                  <Button
                    key={item.id}
                    variant="ghost"
                    size="sm"
                    aria-pressed={group === item.id}
                    className={`h-7 shrink-0 px-2 text-[11px] ${group === item.id ? selectedClass : "text-muted-foreground"}`}
                    onClick={() => patch({ group: item.id })}
                  >
                    {item.id ? t(`catalog.${item.id}`, item.name) : item.name}
                  </Button>
                ))}
              </div>
            </ScrollArea>
          </div>
          <ScrollArea memory={`catalog:${group}:${state.search}:${state.filter}`} viewportClassName="@container">
            {catalog.isLoading || catalog.error ? (
              <Empty loading={catalog.isLoading} error={catalog.error} retry={() => void catalog.refetch()} />
            ) : (
              <>
                <div className="space-y-4 p-3" data-testid="capability-sections">
                  {sections.map((section) => (
                    <section key={section.id} aria-label={t(`catalog.${section.id}`, section.name)}>
                      {!group && (
                        <div className={capabilityGroupHeadingClass}>
                          <h2 className="text-xs font-medium">
                            <button
                              className="group hover:text-primary flex items-center gap-1 text-left"
                              onClick={() => patch({ group: section.id })}
                            >
                              {t(`catalog.${section.id}`, section.name)}
                              <ChevronRight className="text-muted-foreground size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                            </button>
                          </h2>
                          <span className="text-muted-foreground text-xs tabular-nums">{section.rows.length}</span>
                        </div>
                      )}
                      <div className={capabilityGridClass} data-testid="capability-grid">
                        {section.rows.map((permission) => {
                          const prerequisites = ADMIN_PERMISSION_DEPENDENCIES[permission.key] ?? [];
                          const related = computeRolesWithPermission(roles.data ?? [], permission.key);
                          return (
                            <CapabilityItem
                              key={permission.key}
                              permissionKey={permission.key}
                              name={name(permission.key)}
                              description={description(permission.key, permission.description)}
                              onDetail={() => openDetail(permission.key)}
                              testId="capability-card"
                              dependency={
                                prerequisites.length
                                  ? {
                                      label: name(prerequisites[0]),
                                      description: prerequisites.map(name).join(" · "),
                                      onOpen: () => openDetail(prerequisites[0]),
                                    }
                                  : undefined
                              }
                              relatedRoles={{
                                label:
                                  roles.isLoading || roles.error
                                    ? text("rolesWithPermission")
                                    : text("catalogCards.roles", { count: related.length }),
                                onOpen: () => openDetail(permission.key, "roles"),
                              }}
                            />
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
                {!rows.length && <Empty />}
              </>
            )}
          </ScrollArea>
          <Footer>
            <span>{text("catalogView.count", { count: rows.length })}</span>
            <span className="truncate">{text("catalogView.footer")}</span>
          </Footer>
        </div>
        {detail && (
          <PermissionDetail
            key={detail}
            permissionKey={detail}
            initialSection={detailSection}
            onClose={() => setDetail(undefined)}
          />
        )}
      </Workspace>
    </>
  );
}
