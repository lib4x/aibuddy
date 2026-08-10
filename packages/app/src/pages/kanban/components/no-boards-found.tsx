import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { FieldColor } from "@aibuddy/common";

import { Button } from "@/components/ui/button";

import { fieldDotStyle } from "../colors";
import { AddBoardDialog } from "./add-board-dialog";

// Decorative mini-board: a row of stage-capped placeholder columns. Previews
// what a board looks like (color caps + cards) instead of a generic glyph, so
// the empty state foreshadows the product's own visual language.
const DECOR_CAPS: FieldColor[] = ["muted", "info", "purple", "warning"];

export function NoBoardsFound() {
  const { t } = useTranslation("kanban");
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="grid h-full place-content-center place-items-center p-4 text-center">
        <div className="flex items-end gap-2" aria-hidden="true">
          {DECOR_CAPS.map((c, i) => (
            <div key={i} className="border-border/60 bg-card w-16 overflow-hidden rounded-lg border shadow-sm">
              <div className="h-[3px] w-full" style={fieldDotStyle(c)} />
              <div className="space-y-1.5 p-2">
                <div className="bg-muted h-4 rounded" />
                {i % 2 === 0 && <div className="bg-muted h-4 w-3/5 rounded" />}
              </div>
            </div>
          ))}
        </div>
        <div className="max-w-xl">
          <p className="text-foreground mt-8 text-xl font-semibold lg:mt-10">{t("noBoards.title")}</p>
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
