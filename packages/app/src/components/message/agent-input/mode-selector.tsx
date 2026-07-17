import { useState, type ComponentType } from "react";
import { CheckCheck, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// Generic pre-first-send mode selector (approval mode, planning mode, …).
// Each concrete selector supplies its own metas + store binding and this
// component renders the shared popover / locked-chip UI. `i18nPrefix` resolves
// task.json → {prefix}.{mode}.{title,desc} and {prefix}.locked.
// ─────────────────────────────────────────────

export interface ModeMeta<T extends string> {
  mode: T;
  icon: ComponentType<{ className?: string }>;
}

interface ModeSelectorProps<T extends string> {
  /** All selectable modes, in display order. */
  metas: readonly ModeMeta<T>[];
  /** Currently selected mode (the default for a brand-new task). */
  selected: T;
  /** Persist a new selection. */
  onSelect: (mode: T) => void;
  /** When set, the task already exists: render a static locked chip instead. */
  lockedMode?: T | null;
  /** task.json key prefix — resolves `{prefix}.locked` and `{prefix}.{mode}.{title,desc}`. */
  i18nPrefix: string;
}

export function ModeSelector<T extends string>({
  metas,
  selected,
  onSelect,
  lockedMode,
  i18nPrefix,
}: ModeSelectorProps<T>) {
  const { t } = useTranslation("task");
  const [open, setOpen] = useState(false);

  const metaFor = (mode: T): ModeMeta<T> => metas.find((m) => m.mode === mode) ?? metas[0];

  if (lockedMode) {
    const { icon: Icon } = metaFor(lockedMode);
    // Bound for this task → static chip. Absence of the chevron (and any hover
    // affordance) already signals non-interactivity; the tooltip explains why.
    // No trailing lock glyph — it read as a redundant second icon.
    return (
      <span
        className="text-muted-foreground inline-flex items-center gap-1.5 px-1.5 text-xs"
        title={t(`${i18nPrefix}.locked`)}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="max-w-32 truncate">{t(`${i18nPrefix}.${lockedMode}.title`)}</span>
      </span>
    );
  }

  const { icon: SelectedIcon } = metaFor(selected);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PromptInputButton className="text-muted-foreground gap-1.5">
          <SelectedIcon className="size-4 shrink-0" />
          <span className="max-w-32 truncate text-xs">{t(`${i18nPrefix}.${selected}.title`)}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </PromptInputButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        className="w-80 p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {metas.map(({ mode, icon: Icon }) => {
          const isSelected = mode === selected;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => {
                onSelect(mode);
                setOpen(false);
              }}
              className="hover:bg-accent/50 flex w-full items-start gap-3 rounded-md px-2 py-2 text-left transition-colors"
            >
              <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm leading-tight", isSelected && "text-primary font-medium")}>
                  {t(`${i18nPrefix}.${mode}.title`)}
                </p>
                <p className="text-muted-foreground mt-0.5 text-xs leading-snug">{t(`${i18nPrefix}.${mode}.desc`)}</p>
              </div>
              {isSelected && <CheckCheck className="text-primary mt-0.5 size-4 shrink-0" />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
