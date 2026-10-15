import { useState } from "react";
import { useTranslation } from "react-i18next";

import { expandAdminPermissions, removeAdminPermissions, type PermissionGroupWithPermissions } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
import { Input } from "@aibuddy/app/components/ui/input";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";

import { PermissionBindings } from "./permission-bindings";

export function RolePermissions({
  catalog,
  keys,
  disabled,
  onChange,
}: {
  catalog: PermissionGroupWithPermissions[];
  keys: string[];
  disabled: boolean;
  onChange: (keys: string[]) => void;
}) {
  const { t } = useTranslation("rbac");
  const [search, setSearch] = useState("");
  const [activeGroup, setActiveGroup] = useState(catalog[0]?.id);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<"all" | "granted" | "ungranted">("all");
  const query = search.trim().toLowerCase();
  const groups = catalog
    .map((group) => ({
      ...group,
      visible: group.permissions.filter((p) => {
        const matches = [
          t(`catalog.${group.id}`, group.name),
          t(`capability.${p.key.replaceAll(":", "_")}`, p.name),
          p.key,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query);
        return matches && (filter === "all" || (filter === "granted" ? keys.includes(p.key) : !keys.includes(p.key)));
      }),
    }))
    .filter((group) => group.visible.length);
  function toggle(items: string[], checked: boolean) {
    const next = checked ? expandAdminPermissions([...keys, ...items]) : removeAdminPermissions(keys, items);
    const affected = checked
      ? next.filter((key) => !keys.includes(key) && !items.includes(key))
      : keys.filter((key) => !next.includes(key) && !items.includes(key));
    const names = affected.map((key) => t(`capability.${key.replaceAll(":", "_")}`, key)).join(", ");
    if (!checked && affected.length && !window.confirm(t("bindings.removeConfirm", { names }))) return;
    setMessage(checked && affected.length ? t("bindings.added", { names }) : "");
    onChange(next);
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="min-w-48 flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t("roles.searchPermissions")}
          placeholder={t("roles.searchPermissions")}
        />
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          options={["all", "granted", "ungranted"].map((value) => ({
            value: value as typeof filter,
            label: t(`filters.${value}`),
          }))}
        />
      </div>
      <p className="text-muted-foreground text-xs">{t("roles.selectionNote")}</p>
      <p className="text-muted-foreground text-xs">{t("bindings.note")}</p>
      {message && (
        <p role="status" className="bg-muted rounded-md p-3 text-sm">
          {message}
        </p>
      )}
      <nav className="flex flex-wrap gap-2" aria-label={t("tabs.permissions")}>
        {groups.map((group) => (
          <Button
            key={group.id}
            size="sm"
            variant={(groups.find((g) => g.id === activeGroup) ?? groups[0])?.id === group.id ? "secondary" : "ghost"}
            onClick={() => {
              setActiveGroup(group.id);
              setSelected(null);
            }}
          >
            {t(`catalog.${group.id}`, group.name)}{" "}
            <span className="text-muted-foreground">
              {group.permissions.filter((p) => keys.includes(p.key)).length}/{group.permissions.length}
            </span>
          </Button>
        ))}
      </nav>
      {groups.length === 0 && <p className="text-muted-foreground py-8 text-center">{t("status.noResults")}</p>}
      {groups
        .filter((group) => group.id === (groups.find((g) => g.id === activeGroup) ?? groups[0])?.id)
        .map((group) => {
          const on = group.visible.filter((p) => keys.includes(p.key)).length;
          return (
            <section key={group.id} className="card overflow-hidden">
              <div className="bg-muted/40 flex items-center gap-3 border-b px-4 py-3">
                <Checkbox
                  disabled={disabled}
                  aria-label={t("roles.selectVisible", { name: t(`catalog.${group.id}`, group.name) })}
                  checked={on === group.visible.length ? true : on ? "indeterminate" : false}
                  onCheckedChange={(checked) =>
                    toggle(
                      group.visible.map((p) => p.key),
                      checked === true,
                    )
                  }
                />
                <h3 className="flex-1 text-sm font-medium">{t(`catalog.${group.id}`, group.name)}</h3>
                <span className="text-muted-foreground text-xs">
                  {on}/{group.visible.length}
                </span>
              </div>
              {group.visible.map((p) => (
                <div key={p.key} className="flex items-start gap-3 border-b px-4 py-3 last:border-0">
                  <Checkbox
                    className="mt-0.5"
                    disabled={disabled}
                    aria-label={t(`capability.${p.key.replaceAll(":", "_")}`, p.name)}
                    checked={keys.includes(p.key)}
                    onCheckedChange={(checked) => toggle([p.key], checked === true)}
                  />
                  <span className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block text-left text-sm underline-offset-4 hover:underline"
                      onClick={() => setSelected(p.key)}
                    >
                      {t(`capability.${p.key.replaceAll(":", "_")}`, p.name)}
                    </button>
                    <code className="text-muted-foreground text-xs">{p.key}</code>
                  </span>
                  {p.key === "rbac:manage" && (
                    <span className="max-w-48 text-xs text-amber-700 dark:text-amber-400">{t("roles.privileged")}</span>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setSelected(p.key)}>
                    {t("bindings.details")}
                  </Button>
                </div>
              ))}
            </section>
          );
        })}
      {selected && <PermissionBindings permission={selected} />}
    </div>
  );
}
