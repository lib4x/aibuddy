import { useState, type ComponentType } from "react";
import { CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// Generic pre-first-send mode selector (approval mode, planning mode, …).
// Each concrete selector supplies its own metas + store binding and this
// component renders the shared popover UI. `i18nPrefix` resolves task.json →
// {prefix}.{mode}.{title,desc}. Once a task is bound this selector is unmounted:
// the locked value is displayed by the composer's SealedCluster instead.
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
  /** task.json key prefix — resolves `{prefix}.{mode}.{title,desc}`. */
  i18nPrefix: string;
}

export function ModeSelector<T extends string>({ metas, selected, onSelect, i18nPrefix }: ModeSelectorProps<T>) {
  const { t } = useTranslation("task");
  const [open, setOpen] = useState(false);

  const metaFor = (mode: T): ModeMeta<T> => metas.find((m) => m.mode === mode) ?? metas[0];

  const { icon: SelectedIcon } = metaFor(selected);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PromptInputButton className="text-muted-foreground gap-1.5" title={t(`${i18nPrefix}.${selected}.title`)}>
          {/* Icon AND text both reflect the SELECTED value (not the static category) so
              they stay in sync — the icon already tracks the selection, so the label does
              too. Matches the locked chip, which also shows the value. The category lives
              in the popover. No chevron — matches the capability buttons; label collapses
              under @container/bar. */}
          <SelectedIcon className="size-3.5 shrink-0" />
          <span className="hidden max-w-32 truncate text-xs @xl/bar:inline">
            {t(`${i18nPrefix}.${selected}.title`)}
          </span>
        </PromptInputButton>
      </PopoverTrigger>
      {/* 与 ResourcePicker / ModelSelector 统一的「精致浮层」外壳：large-panel 圆角 + 抬升阴影 +
          同一套 side/offset/collisionPadding，让所有 footer 弹层是同一个视觉系统。 */}
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        alignOffset={-4}
        collisionPadding={12}
        className="w-72 overflow-hidden rounded-xl p-1.5 shadow-lg"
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
              // 与 ResourcePicker 行同款：icon 垂直居中（非顶对齐）、gap-2.5、px-2.5 py-2、my-0.5，
              // 选中给紫色浅底 —— 让规划选项和技能/知识库选项读起来是同一种行。
              className={cn(
                "hover:bg-accent my-0.5 flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors",
                isSelected && "bg-muted",
              )}
            >
              <Icon className="text-muted-foreground size-4 shrink-0" />
              {/* flex-1：勾固定居右，与技能/模型选择器成一列 —— 之前"勾离太远"的根因是弹层过宽
                  （w-80），已收窄到 w-72，居右不再突兀。 */}
              {/* 与技能行（ResourcePicker）逐字一致的文字块：block truncate + 自然行高，
                  不再用 leading-tight / mt-0.5 / leading-snug —— 规划就是"技能同款，只是没搜索"。 */}
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-sm", isSelected && "font-medium")}>
                  {t(`${i18nPrefix}.${mode}.title`)}
                </span>
                <span className="text-muted-foreground block truncate text-xs">{t(`${i18nPrefix}.${mode}.desc`)}</span>
              </span>
              {isSelected && <CheckCheck className="text-foreground size-4 shrink-0" />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
