import { useTranslation } from "react-i18next";

import type { FieldColor } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { fieldDotStyle } from "../colors";

// Ordered cold→warm so the row reads as a spectrum, matching how stages span
// a pipeline. `info` (blue) + `purple` widen the palette beyond the semantic
// states so adjacent stages need not collide (see colors.ts).
const COLOR_CHOICES: FieldColor[] = ["muted", "info", "primary", "purple", "warning", "success", "destructive"];

interface ColorPickerProps {
  value: FieldColor | undefined;
  onChange: (color: FieldColor) => void;
}

/**
 * Single-dot popover trigger for stage color selection. Sibling to
 * `StageIconPicker` — used in `EditBoardDialog`'s stage row.
 *
 * Visual: a small filled dot showing the current color (fallback to "muted")
 * wrapped in a ghost button. Clicking opens a popover with all choices
 * laid out horizontally. Dots use inline `style` via `fieldDotStyle` so
 * `success` / `warning` render reliably regardless of Tailwind utility cache.
 */
export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const { t } = useTranslation("kanban");
  const currentColor: FieldColor = value ?? "muted";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hover:bg-muted size-7 rounded-full"
          aria-label={t("editStages.pickColor")}
        >
          <span className="ring-foreground/10 size-3.5 rounded-full ring-1" style={fieldDotStyle(currentColor)} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-2">
        <div className="flex items-center gap-1">
          {COLOR_CHOICES.map((c) => {
            const isSelected = currentColor === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => onChange(c)}
                title={c}
                aria-label={`Color: ${c}`}
                className={cn(
                  "hover:bg-muted ring-offset-background flex size-7 items-center justify-center rounded-full transition-all",
                  isSelected && "ring-foreground/40 ring-2 ring-offset-1",
                )}
              >
                <span className="size-3.5 rounded-full" style={fieldDotStyle(c)} />
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
