import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { AddBoardDialog } from "./add-board-dialog";

export function NoBoardsFound() {
  const { t } = useTranslation("kanban");
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="grid h-full place-content-center place-items-center p-4 text-center">
        <div className="bg-muted flex size-24 items-center justify-center rounded-2xl">
          <Icon icon="mdi:puzzle-outline" className="text-muted-foreground size-12" />
        </div>
        <div className="max-w-xl">
          <p className="text-foreground mt-6 text-xl font-semibold lg:mt-10">{t("noBoards.title")}</p>
          <p className="text-muted-foreground pt-2 text-balance">{t("noBoards.description")}</p>
          <div className="mt-6">
            <Button onClick={() => setOpen(true)} size="lg">
              {t("noBoards.createNewBoard")}
            </Button>
          </div>
        </div>
      </div>

      <AddBoardDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
