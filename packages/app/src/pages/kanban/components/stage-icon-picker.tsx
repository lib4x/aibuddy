import { useTranslation } from "react-i18next";

import type { FieldColor } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { fieldChipStyle } from "../colors";
import { resolveStageIcon, STAGE_ICON_KEYS } from "../stage-icons";

interface StageIconPickerProps {
  value: string | undefined;
  onChange: (icon: string) => void;
  /**
   * Stage color — tints the trigger button to mirror the eventual column-
   * header avatar appearance. Live preview: user picks "green" in the color
   * row → this button instantly turns green, so they see the result without
   * having to save and look back at the board.
   */
  color?: FieldColor;
  /** Optional class merged onto the trigger button (size-9 by default). */
  triggerClassName?: string;
}

/**
 * Compact icon-selection popover used by the board-schema editor. Renders the
 * curated `STAGE_ICONS` set as a grid; selection writes a kebab-case string
 * back to the parent. Standalone so the same control can be reused for any
 * single_select option (not just kanban columns).
 */
export function StageIconPicker({ value, onChange, color, triggerClassName }: StageIconPickerProps) {
  const { t } = useTranslation("kanban");
  const Selected = resolveStageIcon(value);
  const tintStyle = color ? fieldChipStyle(color) : undefined;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={cn(
            "size-9 shrink-0",
            // When tinted, drop the default outline so the tint reads as a
            // solid soft swatch (same look as column-header avatars).
            color && "border-transparent",
            triggerClassName,
          )}
          style={tintStyle}
          aria-label={t("editStages.pickIcon")}
        >
          <Selected className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <div className="text-muted-foreground mb-2 px-1 text-xs">{t("editStages.pickIcon")}</div>
        <div className="grid grid-cols-8 gap-1">
          {STAGE_ICON_KEYS.map((key) => {
            const Icon = resolveStageIcon(key);
            const active = key === value;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChange(key)}
                title={key}
                className={cn(
                  "hover:bg-muted flex size-7 items-center justify-center rounded transition-colors",
                  active && "bg-primary/10 text-primary ring-primary ring-1",
                )}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
