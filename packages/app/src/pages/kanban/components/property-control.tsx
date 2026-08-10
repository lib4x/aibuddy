import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, UserPlus, Users, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, FieldValue } from "@aibuddy/common";
import { resolveDateBound } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { DatePicker } from "@/components/ui/date-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUserSearch } from "@/hooks/queries/use-user";

import { fieldChipStyle, fieldDotStyle } from "../colors";
import { optionLabel } from "../i18n-helpers";

/**
 * Per-field-type value editors, shared by the card detail sheet
 * (`EditCardDialog`) and the inline quick-add draft card (`AddTaskComposer`) so
 * a field edits identically wherever it appears. Each control is borderless
 * (ghost) until focus — inputs read as content, not a stack of frames.
 */

// Shared ghost-style trigger className for borderless inputs / select triggers.
export const ghostTrigger = cn(
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm shadow-none",
  "placeholder:text-muted-foreground/50",
  "hover:bg-muted/40 focus:bg-background focus:border-input data-[state=open]:bg-background data-[state=open]:border-input focus-visible:ring-1 focus-visible:ring-ring/40 focus:outline-none",
  "transition-colors",
);

export function PropertyControl({
  def,
  value,
  onChange,
}: {
  def: FieldDef;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const { t } = useTranslation("kanban");

  switch (def.type) {
    case "text":
      return (
        <input
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
          maxLength={def.maxLen}
          placeholder="—"
          className={ghostTrigger}
        />
      );

    case "single_select":
    case "badge":
      return <SelectFieldControl def={def} value={value} onChange={onChange} t={t} />;

    case "date":
      return (
        <DatePicker
          value={typeof value === "string" ? new Date(value) : null}
          onChange={(d) => onChange(d ? d.toISOString() : null)}
          variant="ghost"
          minDate={resolveDateBound(def.minDate)}
          maxDate={resolveDateBound(def.maxDate)}
          todayLabel={t("task.today")}
          clearLabel={t("task.clear")}
        />
      );

    case "checkbox":
      return (
        <div className="flex h-8 items-center px-2">
          <Checkbox checked={value === true} onCheckedChange={(v) => onChange(v === true)} className="size-4" />
        </div>
      );

    case "number":
      return <NumberControl def={def} value={value} onChange={onChange} />;

    case "contact":
      return <ContactControl def={def} value={value} onChange={onChange} />;

    default:
      return null;
  }
}

/**
 * Stateful number input with local text state so users can type intermediate
 * forms like "1." or "-" without the controlled-by-prop pattern forcing
 * re-renders to the parsed integer. On valid parses we propagate the storage
 * integer (cents for currency, the integer itself for plain). External
 * changes to `value` (e.g. card reload) re-sync local text.
 */
function NumberControl({
  def,
  value,
  onChange,
}: {
  def: Extract<FieldDef, { type: "number" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const isCurrency = def.format === "currency";

  const toDisplay = (v: FieldValue): string =>
    typeof v === "number" ? (isCurrency ? (v / 100).toString() : String(v)) : "";

  const [text, setText] = useState(() => toDisplay(value));

  // Re-sync when the prop changes externally (e.g. external form reset).
  // Only resync when our current text doesn't already correspond to the prop
  // — otherwise typing "1." would round-trip to "1" and eat the dot.
  useEffect(() => {
    const expected = toDisplay(value);
    setText((current) => {
      const parsed = parseFloat(current);
      const currentAsStored =
        current.trim() === ""
          ? null
          : !Number.isFinite(parsed)
            ? "INVALID"
            : isCurrency
              ? Math.round(parsed * 100)
              : Math.round(parsed);
      if (currentAsStored === value) return current;
      return expected;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleChange = (next: string) => {
    setText(next);
    if (next.trim() === "") {
      onChange(null);
      return;
    }
    const parsed = parseFloat(next);
    if (!Number.isFinite(parsed)) {
      // Intermediate input (e.g. "-"); keep local text, don't propagate.
      return;
    }
    const stored = isCurrency ? Math.round(parsed * 100) : Math.round(parsed);
    onChange(stored);
  };

  return (
    <div className="flex items-center">
      {isCurrency && <span className="text-muted-foreground/60 mr-1 text-sm">$</span>}
      <input
        type="number"
        inputMode={isCurrency ? "decimal" : "numeric"}
        step={isCurrency ? "0.01" : "1"}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="—"
        className={ghostTrigger}
      />
    </div>
  );
}

/**
 * Unified select rendering for `single_select` and `badge` fields. They differ
 * only in trigger/item adornment (badge: colored dot in trigger + chip in items);
 * shape and behavior are identical.
 */
function SelectFieldControl({
  def,
  value,
  onChange,
  t,
}: {
  def: Extract<FieldDef, { type: "single_select" } | { type: "badge" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  const stringValue = typeof value === "string" ? value : "";
  // Narrow first so opt's type carries the badge-specific `color` property.
  if (def.type === "badge") {
    const opt = stringValue ? (def.options.find((o) => o.value === stringValue) ?? null) : null;
    return (
      <Select value={stringValue} onValueChange={(v) => onChange(v || null)}>
        <SelectTrigger className={cn(ghostTrigger, !opt && "text-muted-foreground/60")}>
          {opt ? (
            <span className="flex items-center gap-2">
              <span className="size-1.5 rounded-full" style={fieldDotStyle(opt.color)} />
              <span>{optionLabel(def.key, opt, t)}</span>
            </span>
          ) : (
            <SelectValue placeholder="—" />
          )}
        </SelectTrigger>
        <SelectContent matchTriggerWidth>
          {def.options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              <span className="inline-block rounded px-2 py-0.5 text-xs" style={fieldChipStyle(o.color)}>
                {optionLabel(def.key, o, t)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const opt = stringValue ? (def.options.find((o) => o.value === stringValue) ?? null) : null;
  return (
    <Select value={stringValue} onValueChange={(v) => onChange(v || null)}>
      <SelectTrigger className={cn(ghostTrigger, !opt && "text-muted-foreground/60")}>
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent matchTriggerWidth>
        {def.options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {optionLabel(def.key, o, t)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Person picker for `contact` fields — constrained to real system users.
 * Popover combobox backed by `useUserSearch` (≥2 chars, async): you can only
 * pick someone who exists in the system, not type an arbitrary name. Mirrors
 * the channel `MemberPicker` pattern (Command list + avatar rows).
 *
 * Storage stays a plain display-name string (`user.name || user.email`) — no
 * schema/agent/migration change; this only swaps the suggestion source from
 * board history to the user directory and drops free-text entry. Values saved
 * before this change (arbitrary names) still render fine via `ContactChip`.
 */
function ContactControl({
  def,
  value,
  onChange,
}: {
  def: Extract<FieldDef, { type: "contact" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const { t } = useTranslation("kanban");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: results = [], isFetching } = useUserSearch(query);

  const currentName = typeof value === "string" ? value : "";
  const canSearch = query.trim().length >= 2;

  const commit = (name: string | null) => {
    const next = name?.trim() ?? "";
    onChange(next.length > 0 ? next.slice(0, def.maxLen ?? 255) : null);
    setQuery("");
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(ghostTrigger, "group flex items-center gap-2 text-left")}>
          {currentName ? (
            <>
              <AgentAvatar size="sm" name={currentName} flat />
              <span className="flex-1 truncate text-sm">{currentName}</span>
            </>
          ) : (
            <>
              <UserPlus className="text-muted-foreground/40 size-4 shrink-0" />
              <span className="text-muted-foreground/50 flex-1 truncate text-sm">{t("contact.placeholder")}</span>
            </>
          )}
          <ChevronsUpDown className="text-muted-foreground/40 size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 overflow-hidden p-0">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t("contact.searchPlaceholder")} />
          <CommandList>
            <CommandEmpty>
              <div className="text-muted-foreground/60 flex flex-col items-center gap-2 px-4 py-6 text-center">
                <Users className="size-5 opacity-40" />
                <span className="text-xs">
                  {!canSearch ? t("contact.searchHint") : isFetching ? t("contact.searching") : t("contact.noMatch")}
                </span>
              </div>
            </CommandEmpty>
            {results.length > 0 && (
              <CommandGroup>
                {results.map((u) => {
                  const display = u.name || u.email;
                  const selected = display === currentName;
                  return (
                    <CommandItem key={u.id} value={u.id} onSelect={() => commit(display)} className="gap-2.5 py-2">
                      <AgentAvatar size="sm" name={display} avatar={u.avatar} flat />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm">{display}</span>
                        <span className="text-muted-foreground truncate text-xs">
                          {u.username ? `@${u.username}` : u.email}
                        </span>
                      </div>
                      {selected && <Check className="text-primary size-4 shrink-0" />}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {currentName && (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={() => commit(null)}
              className="text-muted-foreground hover:text-foreground hover:bg-muted flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs"
            >
              <X className="size-3.5" />
              {t("contact.clear")}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
