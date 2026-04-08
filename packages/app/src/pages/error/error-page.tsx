import { useCallback } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, useRouteError } from "react-router-dom";

import { Button } from "@/components/ui/button";

export function ErrorPage() {
  const { t } = useTranslation("common");
  const error = useRouteError();

  const message = isRouteErrorResponse(error)
    ? `${error.status} — ${error.statusText}`
    : error instanceof Error
      ? error.message
      : t("error.unknown", "An unexpected error occurred.");

  const handleReload = useCallback(() => {
    window.location.href = "/";
  }, []);

  return (
    <div className="bg-background flex h-svh w-full flex-col items-center justify-center gap-6 px-4">
      <div className="bg-destructive/10 flex size-20 items-center justify-center rounded-2xl">
        <AlertTriangle className="text-destructive size-10" />
      </div>
      <div className="space-y-2 text-center">
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          {t("error.title", "Something went wrong")}
        </h1>
        <p className="text-muted-foreground max-w-md text-sm">{message}</p>
      </div>
      <Button variant="outline" onClick={handleReload}>
        {t("error.reload", "Reload Application")}
      </Button>
    </div>
  );
}
