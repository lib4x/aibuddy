import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import error404Dark from "@/assets/illustrations/error-404-dark.svg";
import error404Light from "@/assets/illustrations/error-404.svg";
import { useRouter } from "@/context/router-context";
import { useTheme } from "@/theme/theme-provider";

export function NotFoundPage() {
  const { t } = useTranslation("common");
  const { navigate } = useRouter();
  const { isDark } = useTheme();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader left={<PageBreadcrumb items={[{ label: t("error.notFound", "Not Found") }]} />} />
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <img src={isDark ? error404Dark : error404Light} alt="404" className="w-full max-w-xs" draggable={false} />
        <div className="space-y-1.5">
          <h1 className="text-foreground text-lg font-semibold">{t("error.notFound", "Not Found")}</h1>
          <p className="text-muted-foreground max-w-sm text-sm">
            {t("error.notFoundDesc", "The page you're looking for doesn't exist or has been moved.")}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => navigate("/tasks")}>
          {t("error.backHome", "Back to Home")}
        </Button>
      </div>
    </div>
  );
}
