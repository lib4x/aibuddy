import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/context/router-context";

/**
 * In-place 403 — rendered by `RouteGate` when an authenticated user lacks the
 * access a route requires. Stays on the current URL (no redirect) so the reason
 * is explicit and the address is shareable, and keeps the nav chrome so the user
 * isn't disoriented. Distinct from `NotFoundPage` (404) and the login redirect
 * (401 / unauthenticated).
 */
export function ForbiddenPage() {
  const { t } = useTranslation("common");
  const { navigate } = useRouter();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader left={<PageBreadcrumb items={[{ label: t("error.forbidden", "Access Denied") }]} />} />
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <div className="bg-muted text-muted-foreground flex size-16 items-center justify-center rounded-full">
          <ShieldAlert className="size-8" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-foreground text-lg font-semibold">{t("error.forbidden", "Access Denied")}</h1>
          <p className="text-muted-foreground max-w-sm text-sm">
            {t("error.forbiddenDesc", "You don't have permission to view this page.")}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => navigate("/tasks")}>
          {t("error.backHome", "Back to Home")}
        </Button>
      </div>
    </div>
  );
}
