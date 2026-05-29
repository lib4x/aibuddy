import { ChevronDown, ListFilter, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { USER_EVENT_VARIANTS, type UserEventVariant } from "@/components/calendar-view";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** Event sources shown on the calendar. */
export type EventSource = "events" | "schedules";
export const EVENT_SOURCES: readonly EventSource[] = ["events", "schedules"] as const;

/**
 * Color dot rendered next to each variant label. Same palette tokens that
 * back the event tiles in the main calendar — visual continuity between
 * filter selection and rendered events.
 */
const VARIANT_DOT_COLOR: Record<UserEventVariant, string> = {
  default: "var(--primary)",
  green: "var(--token-green-500)",
  amber: "var(--token-amber-500)",
  red: "var(--token-rose-500)",
  purple: "var(--token-purple-500)",
  gray: "var(--token-gray-500)",
};

export interface CalendarFilterMenuProps {
  /** Which event sources are currently shown on the calendar. */
  visibleSources: Set<EventSource>;
  onToggleSource: (source: EventSource) => void;
  onSetAllSources: (all: boolean) => void;
  /** Which user-event color variants are currently shown. */
  visibleVariants: Set<UserEventVariant>;
  onToggleVariant: (variant: UserEventVariant) => void;
  onSetAllVariants: (all: boolean) => void;
  onClearFilter: () => void;
}

export function CalendarFilterMenu({
  visibleSources,
  onToggleSource,
  onSetAllSources,
  visibleVariants,
  onToggleVariant,
  onSetAllVariants,
  onClearFilter,
}: CalendarFilterMenuProps) {
  const { t } = useTranslation("calendar");

  const sourcesAllChecked = visibleSources.size === EVENT_SOURCES.length;
  const variantsAllChecked = visibleVariants.size === USER_EVENT_VARIANTS.length;
  const hasFilter = !sourcesAllChecked || !variantsAllChecked;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="text-foreground/80 hover:bg-muted hover:text-foreground data-[state=open]:bg-muted flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors"
        >
          <ListFilter className="size-4 shrink-0" />
          <span>{t("toolbar.filter.label")}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {hasFilter && (
          <>
            <DropdownMenuItem onClick={onClearFilter} className="pl-7">
              <X className="size-4" />
              {t("toolbar.filter.clear")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}

        {/* pl-7 on SubTriggers — aligns the trigger text with the level-2
         * CheckboxItem text (which has pl-7 to leave room for the check
         * indicator). N/M badge appears only when the dimension is partially
         * filtered (so the user sees state at a glance). */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="pl-7">
            <span className="flex-1">{t("toolbar.filter.bySource")}</span>
            {!sourcesAllChecked && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {visibleSources.size}/{EVENT_SOURCES.length}
              </span>
            )}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {/* "全选 / 取消全选" toggle at top — matches Outlook's filter
             * UX. State-driven label: deselect when full, select when not. */}
            <DropdownMenuItem
              className="text-muted-foreground hover:text-foreground pl-7 text-xs"
              onClick={() => onSetAllSources(!sourcesAllChecked)}
              onSelect={(e) => e.preventDefault()}
            >
              {sourcesAllChecked ? t("toolbar.filter.deselectAll") : t("toolbar.filter.selectAll")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={visibleSources.has("events")}
              onCheckedChange={() => onToggleSource("events")}
              onSelect={(e) => e.preventDefault()}
              className="pl-7"
            >
              {t("sidebar.sourceEvents")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={visibleSources.has("schedules")}
              onCheckedChange={() => onToggleSource("schedules")}
              onSelect={(e) => e.preventDefault()}
              className="pl-7"
            >
              {t("sidebar.sourceSchedules")}
            </DropdownMenuCheckboxItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="pl-7">
            <span className="flex-1">{t("toolbar.filter.byCategory")}</span>
            {!variantsAllChecked && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {visibleVariants.size}/{USER_EVENT_VARIANTS.length}
              </span>
            )}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            <DropdownMenuItem
              className="text-muted-foreground hover:text-foreground pl-7 text-xs"
              onClick={() => onSetAllVariants(!variantsAllChecked)}
              onSelect={(e) => e.preventDefault()}
            >
              {variantsAllChecked ? t("toolbar.filter.deselectAll") : t("toolbar.filter.selectAll")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {USER_EVENT_VARIANTS.map((variant) => (
              <DropdownMenuCheckboxItem
                key={variant}
                checked={visibleVariants.has(variant)}
                onCheckedChange={() => onToggleVariant(variant)}
                onSelect={(e) => e.preventDefault()}
                className="pl-7"
              >
                <span
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: VARIANT_DOT_COLOR[variant] }}
                />
                {t(`dialog.colors.${variant}`)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
