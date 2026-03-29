import { Bell } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { LanguageMenu } from "./language-menu";

export function NavGlobalActions() {
  const { t } = useTranslation("common");

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground h-8 w-8"
        title={t("notifications", "Notifications")}
      >
        <Bell className="size-4" />
      </Button>
      <LanguageMenu />
    </>
  );
}
