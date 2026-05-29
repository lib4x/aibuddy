import { useEffect, useMemo, useState } from "react";
import { Bell, Check, ClipboardList, Trash2, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import {
  USER_EVENT_TYPES,
  USER_EVENT_VARIANTS,
  type UserEventType,
  type UserEventVariant,
} from "@/components/calendar-view";
import { Button } from "@/components/ui/button";
import { DateTimePicker } from "@/components/ui/datetime-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCalendarEventActions, type UserCalendarEvent } from "@/stores/calendar-event-store";

export interface EventDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * When provided, the dialog is in edit mode: form pre-fills from the event,
   * submit calls updateEvent, and a Delete button is shown. When omitted, the
   * dialog is in create mode and submit calls addEvent.
   */
  event?: UserCalendarEvent;
  /** Create-mode only: pre-fills the start time. Ignored when editing. */
  initialStart?: Date;
  /**
   * Read-only mode (used when viewing a past event whose end time has passed).
   * All inputs disabled, save/delete buttons hidden — only a Close action.
   */
  readOnly?: boolean;
}

/**
 * Swatch color — matches `--token-{name}-500` palette tokens. Schedule-X's
 * EVENT_CALENDARS map uses the same values for rendering event tiles.
 */
const SWATCH_COLOR: Record<UserEventVariant, string> = {
  default: "var(--primary)",
  green: "var(--token-green-500)",
  amber: "var(--token-amber-500)",
  red: "var(--token-rose-500)",
  purple: "var(--token-purple-500)",
  gray: "var(--token-gray-500)",
};

const TYPE_ICON: Record<UserEventType, LucideIcon> = {
  meeting: Users,
  reminder: Bell,
  agenda: ClipboardList,
};

export function EventDialog({ open, onOpenChange, event, initialStart, readOnly = false }: EventDialogProps) {
  const { t } = useTranslation("calendar");
  const { addEvent, updateEvent, removeEvent } = useCalendarEventActions();

  const isEdit = event != null;
  const isView = isEdit && readOnly;

  const defaults = useMemo(() => buildDefaults(event, initialStart), [event, initialStart]);
  const [title, setTitle] = useState(defaults.title);
  const [start, setStart] = useState<Date>(defaults.start);
  const [end, setEnd] = useState<Date>(defaults.end);
  const [description, setDescription] = useState(defaults.description);
  const [variant, setVariant] = useState<UserEventVariant>(defaults.variant);
  const [type, setType] = useState<UserEventType>(defaults.type);

  // Reset whenever the dialog opens — avoids stale state from the last invocation.
  useEffect(() => {
    if (!open) return;
    const next = buildDefaults(event, initialStart);
    setTitle(next.title);
    setStart(next.start);
    setEnd(next.end);
    setDescription(next.description);
    setVariant(next.variant);
    setType(next.type);
  }, [open, event, initialStart]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isView) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toast.error(t("dialog.errors.titleRequired"));
      return;
    }
    if (!(end.getTime() > start.getTime())) {
      toast.error(t("dialog.errors.endBeforeStart"));
      return;
    }

    const payload = {
      title: trimmedTitle,
      start: start.getTime(),
      end: end.getTime(),
      description: description.trim() || undefined,
      variant,
      type,
    };

    if (isEdit) {
      updateEvent(event.id, payload);
      toast.success(t("dialog.toast.updated"));
    } else {
      addEvent(payload);
      toast.success(t("dialog.toast.created"));
    }
    onOpenChange(false);
  };

  const handleDelete = () => {
    if (!isEdit) return;
    removeEvent(event.id);
    toast.success(t("dialog.toast.deleted"));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {isView ? t("dialog.titles.view") : isEdit ? t("dialog.titles.edit") : t("dialog.titles.new")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {isView ? t("dialog.titles.view") : isEdit ? t("dialog.titles.edit") : t("dialog.titles.new")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="event-title" className="text-xs">
              {t("dialog.fields.title")}
            </Label>
            <Input
              id="event-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("dialog.fields.titlePlaceholder")}
              autoFocus={!isView}
              maxLength={100}
              disabled={isView}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="event-start" className="text-xs">
                {t("dialog.fields.start")}
              </Label>
              <DateTimePicker id="event-start" value={start} onChange={setStart} disabled={isView} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-end" className="text-xs">
                {t("dialog.fields.end")}
              </Label>
              <DateTimePicker id="event-end" value={end} onChange={setEnd} disabled={isView} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="event-description" className="text-xs">
              {t("dialog.fields.description")}
            </Label>
            <Textarea
              id="event-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("dialog.fields.descriptionPlaceholder")}
              rows={3}
              maxLength={500}
              disabled={isView}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t("dialog.fields.type")}</Label>
            <div className="inline-flex gap-1 rounded-md border p-0.5">
              {USER_EVENT_TYPES.map((option) => {
                const isActive = type === option;
                const Icon = TYPE_ICON[option];
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setType(option)}
                    disabled={isView}
                    className={cn(
                      "flex h-7 items-center gap-1.5 rounded-sm px-3 text-sm font-medium transition-colors",
                      isActive
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      isView && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    {t(`dialog.types.${option}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t("dialog.fields.color")}</Label>
            <div className="flex items-center gap-2">
              {USER_EVENT_VARIANTS.map((option) => {
                const isActive = variant === option;
                return (
                  <Tooltip key={option}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={t(`dialog.colors.${option}`)}
                        aria-pressed={isActive}
                        onClick={() => setVariant(option)}
                        disabled={isView}
                        className={cn(
                          "ring-offset-background relative size-7 rounded-full transition-all",
                          "focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
                          isActive ? "ring-ring ring-2 ring-offset-2" : "hover:scale-110",
                          isView && "cursor-not-allowed opacity-50",
                        )}
                        style={{ backgroundColor: SWATCH_COLOR[option] }}
                      >
                        {isActive && (
                          <Check className="text-primary-foreground absolute inset-0 m-auto size-3.5" strokeWidth={3} />
                        )}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{t(`dialog.colors.${option}`)}</TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>

          <DialogFooter className="sm:justify-between">
            {isEdit && !isView ? (
              <Button type="button" variant="destructive" onClick={handleDelete}>
                <Trash2 className="size-4" />
                {t("dialog.delete")}
              </Button>
            ) : (
              <div /> /* spacer so Cancel + Submit stay right-aligned */
            )}
            <div className="flex items-center gap-2">
              {isView ? (
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  {t("dialog.close")}
                </Button>
              ) : (
                <>
                  <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                    {t("dialog.cancel")}
                  </Button>
                  <Button type="submit">{isEdit ? t("dialog.submit.edit") : t("dialog.submit.new")}</Button>
                </>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface DialogDefaults {
  title: string;
  start: Date;
  end: Date;
  description: string;
  variant: UserEventVariant;
  type: UserEventType;
}

function buildDefaults(event: UserCalendarEvent | undefined, initialStart: Date | undefined): DialogDefaults {
  if (event) {
    return {
      title: event.title,
      start: new Date(event.start),
      end: new Date(event.end),
      description: event.description ?? "",
      variant: event.variant ?? "default",
      type: event.type ?? "meeting",
    };
  }
  const start = initialStart ?? roundToNearestHalfHour(new Date());
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { title: "", start, end, description: "", variant: "default", type: "meeting" };
}

function roundToNearestHalfHour(date: Date): Date {
  const rounded = new Date(date);
  const minutes = rounded.getMinutes();
  if (minutes < 30) rounded.setMinutes(30);
  else {
    rounded.setHours(rounded.getHours() + 1);
    rounded.setMinutes(0);
  }
  rounded.setSeconds(0);
  rounded.setMilliseconds(0);
  return rounded;
}
