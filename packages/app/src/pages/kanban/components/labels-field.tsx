import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useKanbanLabels } from "../hooks/use-kanban";
import { colorClasses, type Label as LabelType } from "../types";

interface LabelsFieldProps {
  value?: LabelType[];
  onChange: (value: LabelType[]) => void;
}

export function LabelsField({ value = [], onChange }: LabelsFieldProps) {
  const { t } = useTranslation("kanban");
  const { data: allLabels = [] } = useKanbanLabels();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const filteredLabels =
    query === "" ? allLabels : allLabels.filter((label) => label.text.toLowerCase().includes(query.toLowerCase()));

  const toggleLabel = (label: LabelType) => {
    const exists = value.find((v) => v.id === label.id);
    if (exists) {
      onChange(value.filter((v) => v.id !== label.id));
    } else {
      onChange([...value, label]);
    }
  };

  const removeLabel = (id: string) => {
    onChange(value.filter((v) => v.id !== id));
  };

  return (
    <div className="space-y-1.5">
      <Label>{t("task.labels")}</Label>

      <div className="flex flex-wrap gap-1.5">
        {value.length > 0 ? (
          value.map((label) => (
            <Badge
              key={label.id}
              variant="outline"
              className={cn("cursor-pointer gap-1", colorClasses[label.color].text)}
              onClick={() => removeLabel(label.id)}
            >
              {label.text}
              <Icon icon="mdi:close-circle-outline" className="size-3" />
            </Badge>
          ))
        ) : (
          <span className="text-muted-foreground text-sm italic">{t("task.noLabelsSelected")}</span>
        )}
      </div>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="w-full justify-between">
            {t("task.selectLabels")}
            <Icon icon="mdi:chevron-down" className={cn("size-4 transition-transform", open && "rotate-180")} />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-2" align="start" style={{ width: "var(--radix-popover-trigger-width)" }}>
          <Input
            placeholder={t("task.searchLabels")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="mb-2"
          />
          <div className="max-h-48 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()}>
            {filteredLabels.length === 0 ? (
              <p className="text-muted-foreground py-2 text-center text-sm">{t("task.nothingFound")}</p>
            ) : (
              filteredLabels.map((label) => {
                const isSelected = value.some((v) => v.id === label.id);
                return (
                  <button
                    key={label.id}
                    type="button"
                    className={cn(
                      "hover:bg-accent flex w-full items-center justify-between rounded-md px-3 py-2 text-sm transition-colors",
                      isSelected && "bg-accent",
                    )}
                    onClick={() => toggleLabel(label)}
                  >
                    <span className="flex items-center gap-2">
                      <span className={cn("size-2 rounded-full", colorClasses[label.color].dot)} />
                      <span className={isSelected ? "font-medium" : ""}>{label.text}</span>
                    </span>
                    {isSelected && <Icon icon="mdi:check-all" className="size-4" />}
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
