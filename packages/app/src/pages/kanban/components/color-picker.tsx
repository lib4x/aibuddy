import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import { colorClasses, KANBAN_COLORS, type KanbanColor } from "../types";

interface ColorPickerProps {
  value: string;
  onChange: (value: KanbanColor) => void;
  label?: string;
}

export function ColorPicker({ value, onChange, label }: ColorPickerProps) {
  return (
    <div>
      {label && <Label className="mb-2 block">{label}</Label>}
      <RadioGroup value={value} onValueChange={(v) => onChange(v as KanbanColor)} className="flex gap-1.5">
        {KANBAN_COLORS.map((color) => (
          <label key={color} className="cursor-pointer">
            <RadioGroupItem value={color} className="sr-only" />
            <div
              className={cn(
                "ring-offset-background size-5 rounded-full ring-offset-2 transition-all",
                colorClasses[color].bg,
                value === color && "ring-2",
                colorClasses[color].ring,
              )}
            />
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}
