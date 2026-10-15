import { useTranslation } from "react-i18next";

import { RequestsTab } from "./requests-tab";

export function ChangesPage() {
  const { t } = useTranslation("rbac");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-2 pt-0">
      <div className="pb-2 pt-4">
        <h1 className="text-lg font-semibold">{t("nav.changes")}</h1>
      </div>

      <div className="bg-card mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <RequestsTab />
      </div>
    </div>
  );
}
