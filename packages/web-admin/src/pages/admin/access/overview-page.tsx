import { useTranslation } from "react-i18next";

export function OverviewPage() {
  const { t } = useTranslation("rbac");

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <p className="text-muted-foreground text-sm">{t("overview.placeholder")}</p>
    </div>
  );
}
