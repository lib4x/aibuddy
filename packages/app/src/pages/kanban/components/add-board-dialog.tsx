import { useEffect, useState } from "react";
import { LayoutDashboard } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { BoardTemplate } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBoardTemplateList, useCreateBoard } from "@/hooks/queries/use-kanban";

import { templateDescription, templateName } from "../i18n-helpers";
import { resolveStageIcon } from "../stage-icons";
import { useKanbanUIStore } from "../store/kanban-store";

interface AddBoardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Create-board flow — v1: pick a template + override name.
 *
 * No column editor: columns are part of the template (single_select options
 * on the column-grouping field). v2 adds custom-board creation when we ship
 * a board-schema editor.
 */
export function AddBoardDialog({ open, onOpenChange }: AddBoardDialogProps) {
  const { t } = useTranslation("kanban");
  const { data: templates } = useBoardTemplateList();
  const createBoard = useCreateBoard();
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [name, setName] = useState("");

  // When the dialog opens, default-select the first template and prefill name with
  // the localized template name (so zh users start with "候选人流水线", en with "Candidate Pipeline").
  useEffect(() => {
    if (open && templates && templates.length > 0) {
      const first = templates[0];
      setSelectedKey(first.key);
      setName(templateName(first, t));
    } else if (!open) {
      setSelectedKey(null);
      setName("");
    }
  }, [open, templates, t]);

  const selected = templates?.find((tpl) => tpl.key === selectedKey) ?? null;

  const handleSelect = (tpl: BoardTemplate) => {
    setSelectedKey(tpl.key);
    setName(templateName(tpl, t));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKey || !name.trim()) return;
    createBoard.mutate(
      { templateKey: selectedKey, name: name.trim() },
      {
        onSuccess: (board) => setActiveBoardId(board.id),
      },
    );
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addBoard.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
          <div className="space-y-2">
            <Label>{t("addBoard.template")}</Label>
            <div className="space-y-2">
              {templates?.map((tpl) => {
                const Icon = tpl.icon ? resolveStageIcon(tpl.icon) : LayoutDashboard;
                const active = selectedKey === tpl.key;
                return (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() => handleSelect(tpl)}
                    className={cn(
                      "border-border flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors",
                      active ? "border-primary bg-primary/5" : "hover:bg-muted",
                    )}
                  >
                    <div
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-lg",
                        active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{templateName(tpl, t)}</div>
                      <div className="text-muted-foreground mt-1 text-xs">{templateDescription(tpl, t)}</div>
                      <div className="text-muted-foreground text-2xs mt-1">
                        {t("addBoard.fieldsCount", { count: tpl.fields.length })}
                      </div>
                    </div>
                  </button>
                );
              })}
              {!templates && <div className="text-muted-foreground text-xs">{t("addBoard.loadingTemplates")}</div>}
              {templates && templates.length === 0 && (
                <div className="text-muted-foreground text-xs">{t("addBoard.noTemplates")}</div>
              )}
            </div>
          </div>

          {selected && (
            <div className="space-y-2">
              <Label>{t("addBoard.boardName")}</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("addBoard.boardNamePlaceholder")}
              />
            </div>
          )}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("addBoard.cancel")}
            </Button>
            <Button type="submit" disabled={!selectedKey || !name.trim()}>
              {t("addBoard.createBoard")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
