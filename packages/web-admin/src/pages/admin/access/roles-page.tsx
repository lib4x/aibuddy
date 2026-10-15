import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { FilterBar } from "@aibuddy/web-admin/components/filter-bar";

import { PermissionsTab } from "./permissions-tab";
import { RolesTab } from "./roles-tab";

type RolesSubTab = "roles" | "permissions";

export function RolesPage() {
  const { t } = useTranslation("rbac");
  const [sub, setSub] = useState<RolesSubTab>("roles");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const beforeLink = (event: MouseEvent) => {
      const link =
        event.target instanceof Element ? event.target.closest("a[href]") : null;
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-2 pt-0">
      <div className="pb-2 pt-4">
        <h1 className="text-lg font-semibold">{t("nav.roles")}</h1>
      </div>

      <FilterBar className="px-0">
        <SegmentedControl
          value={sub}
          onChange={(next) => {
            if (!dirty || window.confirm(t("roles.discardConfirm"))) {
              setDirty(false);
              setSub(next as RolesSubTab);
            }
          }}
          options={[
            { value: "roles", label: t("tabs.roles") },
            { value: "permissions", label: t("tabs.permissions") },
          ]}
        />
      </FilterBar>

      <div className="bg-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        {sub === "roles" && <RolesTab onDirtyChange={setDirty} />}
        {sub === "permissions" && <PermissionsTab />}
      </div>
    </div>
  );
}
