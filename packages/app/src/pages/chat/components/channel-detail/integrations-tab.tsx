import { Blocks } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function IntegrationsTab() {
  const { t } = useTranslation("chat");

  return (
    <div className="flex flex-col gap-3">
      <div className="bg-card border-border/60 rounded-lg border p-4">
        <div className="flex items-start gap-3">
          <div className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-md">
            <Blocks className="size-5" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="text-foreground text-sm font-semibold">{t("channel.integrationsTab.appsTitle")}</span>
              <Badge variant="secondary" className="text-2xs px-1.5 py-0">
                {t("channel.integrationsTab.comingSoon")}
              </Badge>
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {t("channel.integrationsTab.appsDescription")}
            </p>
            <div>
              <Button size="sm" variant="outline" disabled className="h-7 text-xs">
                {t("channel.integrationsTab.appsButton")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
