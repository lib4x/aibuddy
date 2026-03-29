import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function ActionMenu() {
  const { t } = useTranslation("analytics");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs">
          <Icon icon="mdi:dots-vertical" className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem>{t("actionMenu.action")}</DropdownMenuItem>
        <DropdownMenuItem>{t("actionMenu.anotherAction")}</DropdownMenuItem>
        <DropdownMenuItem>{t("actionMenu.otherAction")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>{t("actionMenu.separatedAction")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
