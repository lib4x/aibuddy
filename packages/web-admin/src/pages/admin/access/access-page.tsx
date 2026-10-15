import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { FilterBar } from "@aibuddy/web-admin/components/filter-bar";

import { AuditTab } from "./audit-tab";
import { OrgsTab } from "./orgs-tab";
import { PermissionsTab } from "./permissions-tab";
import { RequestsTab } from "./requests-tab";
import { RolesTab } from "./roles-tab";
import { RulesTab } from "./rules-tab";

type AccessTab = "roles" | "permissions" | "orgs" | "rules" | "audit" | "requests";

/**
 * "角色与权限" — one admin surface, two internal tabs (Roles / Permissions).
 * Shell matches `admin/users`: `Admin > Access` breadcrumb header, a `FilterBar`
 * toolbar carrying the `SegmentedControl` tab switcher, then a `bg-card rounded-lg`
 * panel holding the tab's master/detail — same visual language as the users DataTable.
 */
export function AccessPage() {
  const { t } = useTranslation("rbac");
  const { t: tAdmin } = useTranslation("admin");
  const [tab, setTab] = useState<AccessTab>("roles");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const beforeLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link && !window.confirm(t("roles.discardConfirm"))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", beforeLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", beforeLink, true);
    };
  }, [dirty, t]);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: tAdmin("sidebar.title", "Admin"), href: "/admin/users" },
              { label: tAdmin("sidebar.access", "Access") },
            ]}
          />
        }
      />

      <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
        <div className="pt-4 pb-2">
          <h1 className="text-lg font-semibold">{t("title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t("subtitle")}</p>
        </div>
        {/* px-0: the page frame already provides the horizontal padding. */}
        <FilterBar className="px-0">
          <SegmentedControl
            value={tab}
            onChange={(next) => {
              if (!dirty || window.confirm(t("roles.discardConfirm"))) {
                setDirty(false);
                setTab(next as AccessTab);
              }
            }}
            options={[
              { value: "roles", label: t("tabs.roles", "Roles") },
              { value: "permissions", label: t("tabs.permissions", "Permissions") },
              { value: "orgs", label: t("tabs.orgs", "Orgs") },
              { value: "rules", label: t("tabs.rules", "Rules") },
              { value: "audit", label: t("tabs.audit", "Audit log") },
              { value: "requests", label: t("tabs.requests", "Change requests") },
            ]}
          />
        </FilterBar>
        <div className="bg-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          {tab === "roles" && <RolesTab onDirtyChange={setDirty} />}
          {tab === "permissions" && <PermissionsTab />}
          {tab === "orgs" && <OrgsTab />}
          {tab === "rules" && <RulesTab />}
          {tab === "audit" && <AuditTab />}
          {tab === "requests" && <RequestsTab />}
        </div>
      </div>
    </div>
  );
}
