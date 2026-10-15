import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { FilterBar } from "@aibuddy/web-admin/components/filter-bar";

import { OrgsTab } from "./orgs-tab";
import { RulesTab } from "./rules-tab";

type RulesSubTab = "rules" | "orgs";

export function RulesPage() {
  const { t } = useTranslation("rbac");
  const [sub, setSub] = useState<RulesSubTab>("rules");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-2 pt-0">
      <div className="pb-2 pt-4">
        <h1 className="text-lg font-semibold">{t("nav.rules")}</h1>
      </div>

      <FilterBar className="px-0">
        <SegmentedControl
          value={sub}
          onChange={(next) => setSub(next as RulesSubTab)}
          options={[
            { value: "rules", label: t("tabs.rules") },
            { value: "orgs", label: t("tabs.orgs") },
          ]}
        />
      </FilterBar>

      <div className="bg-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        {sub === "rules" && <RulesTab />}
        {sub === "orgs" && <OrgsTab />}
      </div>
    </div>
  );
}
