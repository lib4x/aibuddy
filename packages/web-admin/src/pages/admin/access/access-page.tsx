import { useState } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { FilterBar } from "@aibuddy/web-admin/components/filter-bar";

import { PermissionsTab } from "./permissions-tab";
import { RolesTab } from "./roles-tab";

type AccessTab = "roles" | "permissions";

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
        {/* px-0: the page frame already provides the horizontal padding. */}
        <FilterBar className="px-0">
          <SegmentedControl
            value={tab}
            onChange={setTab}
            options={[
              { value: "roles", label: t("tabs.roles", "Roles") },
              { value: "permissions", label: t("tabs.permissions", "Permissions") },
            ]}
          />
        </FilterBar>
        <div className="bg-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
          {tab === "roles" ? <RolesTab /> : <PermissionsTab />}
        </div>
      </div>
    </div>
  );
}
