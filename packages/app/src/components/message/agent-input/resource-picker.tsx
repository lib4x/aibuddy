import { useState, type ReactNode } from "react";
import { CheckCheck } from "lucide-react";

import { cn } from "@/lib/utils";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// ResourcePicker — one generic "search + multi-select checklist" popover, reused
// by every editable composer capability (skills / knowledge / MCP). Search-first
// like the model selector: the trigger already names the capability, so there's
// no title header — the popover opens straight to the search box + list. Purely
// presentational; the caller owns the data + selection store.
// ─────────────────────────────────────────────

export interface ResourcePickerItem {
  id: string;
  name: string;
  /** One-line secondary text (e.g. summary · scope). */
  desc?: string;
  /** Per-row leading icon. */
  icon?: ReactNode;
}

export function ResourcePicker({
  trigger,
  items,
  selected,
  onToggle,
  searchPlaceholder,
  emptyText,
  align = "start",
}: {
  trigger: ReactNode;
  items: ResourcePickerItem[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  searchPlaceholder: string;
  emptyText: string;
  align?: "start" | "center" | "end";
}) {
  // Controlled so selecting a row toggles WITHOUT closing — multi-select stays
  // open until the user clicks out / presses Esc (Radix drives those via onOpenChange).
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      {/* Composer sits at the viewport bottom — open upward, matching the model /
          planning-mode selectors so every footer picker pops the same direction.
          「精致浮层」质感：large-panel 圆角（xl）+ 抬升阴影（lg）；collisionPadding 让它离
          视口/composer 边缘留白、sideOffset 离触发器留空隙 —— 悬浮而非贴边。 */}
      <PopoverContent
        side="top"
        align={align}
        sideOffset={8}
        alignOffset={-4}
        collisionPadding={12}
        className="w-72 overflow-hidden rounded-xl p-0 shadow-lg"
      >
        <Command>
          <CommandInput variant="filled" placeholder={searchPlaceholder} />
          {/* p-1.5 insets the rows so the rounded hover pulls cleanly off the edge；行距更松（py-2 + my-0.5）留呼吸。
              scrollbar-thin 与 ModelSelector 一致，取代原生粗滚动条。 */}
          <CommandList className="max-h-72 scrollbar-thin p-1.5">
            <CommandEmpty className="text-muted-foreground py-6 text-center text-xs">{emptyText}</CommandEmpty>
            {items.map((item) => {
              const on = selected.has(item.id);
              return (
                <CommandItem
                  key={item.id}
                  value={`${item.name} ${item.desc ?? ""}`}
                  onSelect={() => onToggle(item.id)}
                  // 选中行给中性浅底（bg-muted）+ 加粗 + 勾，不用主题色 —— 跨主题一致、长列表也不花。
                  // my-0.5 让相邻行留出缝隙，读作独立条目而非一整坨。
                  className={cn("my-0.5 gap-2.5 rounded-md px-2.5 py-2", on && "bg-muted")}
                >
                  {item.icon && <span className="flex size-4 shrink-0 items-center justify-center">{item.icon}</span>}
                  {/* flex-1：勾固定居右，与模型/规划选择器成一列，整体协调。 */}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", on && "font-medium")}>{item.name}</span>
                    {item.desc && <span className="text-muted-foreground block truncate text-xs">{item.desc}</span>}
                  </span>
                  {on && <CheckCheck className="text-foreground size-4 shrink-0" />}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
