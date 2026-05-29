import type { LucideIcon } from "lucide-react";
import { CalendarPlus2, ChevronDown, Columns4, LayoutGrid, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { type CalendarViewName, type UserEventVariant } from "@/components/calendar-view";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";

import { CalendarFilterMenu, type EventSource } from "./calendar-filter-menu";

interface ViewTab {
  key: "day" | "week" | "month";
  view: CalendarViewName;
  icon: LucideIcon;
  i18nKey: string;
}

const VIEW_TABS: ViewTab[] = [
  { key: "day", view: "day", icon: Square, i18nKey: "view.day" },
  { key: "week", view: "week", icon: Columns4, i18nKey: "view.week" },
  { key: "month", view: "month-grid", icon: LayoutGrid, i18nKey: "view.month" },
];

export interface CalendarToolbarProps {
  activeView: CalendarViewName;
  onViewChange: (view: CalendarViewName) => void;
  onNewEvent: () => void;
  /** Filter state — see CalendarFilterMenu. */
  visibleSources: Set<EventSource>;
  onToggleSource: (source: EventSource) => void;
  onSetAllSources: (all: boolean) => void;
  visibleVariants: Set<UserEventVariant>;
  onToggleVariant: (variant: UserEventVariant) => void;
  onSetAllVariants: (all: boolean) => void;
  onClearFilter: () => void;
}

export function CalendarToolbar({
  activeView,
  onViewChange,
  onNewEvent,
  visibleSources,
  onToggleSource,
  onSetAllSources,
  visibleVariants,
  onToggleVariant,
  onSetAllVariants,
  onClearFilter,
}: CalendarToolbarProps) {
  // Inline content only — the host (NavPanelHeader.left slot) provides the bar
  // chrome (height, padding, borders, background).
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <NewEventButton onClick={onNewEvent} />

      <Separator orientation="vertical" className="mx-1 h-6" />

      {VIEW_TABS.map((tab) => (
        <ViewTabButton
          key={tab.key}
          tab={tab}
          active={tab.view === activeView}
          onClick={() => onViewChange(tab.view)}
        />
      ))}

      <Separator orientation="vertical" className="mx-1 h-6" />

      <CalendarFilterMenu
        visibleSources={visibleSources}
        onToggleSource={onToggleSource}
        onSetAllSources={onSetAllSources}
        visibleVariants={visibleVariants}
        onToggleVariant={onToggleVariant}
        onSetAllVariants={onSetAllVariants}
        onClearFilter={onClearFilter}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function NewEventButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation("calendar");

  return (
    <DropdownMenu>
      <div className="flex items-center">
        <Button size="sm" className="h-8 gap-1.5 rounded-r-none pr-2" onClick={onClick}>
          <CalendarPlus2 className="size-4" />
          {t("toolbar.newEvent")}
        </Button>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            className="border-l-primary-foreground/20 h-8 w-7 rounded-l-none border-l px-0"
            aria-label={t("toolbar.newEvent")}
          >
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={onClick}>
          <CalendarPlus2 className="size-4" />
          {t("toolbar.newEvent")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ViewTabButton({ tab, active, onClick }: { tab: ViewTab; active: boolean; onClick: () => void }) {
  const { t } = useTranslation("calendar");
  const Icon = tab.icon;

  return (
    <button
      type="button"
      onClick={onClick}
      data-active={active}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors",
        active ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span>{t(tab.i18nKey)}</span>
    </button>
  );
}
