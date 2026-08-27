import { resolveOptions, type FilterDef, type FilterState, type FilterValue } from "@/lib/filter";
import { cn } from "@/lib/utils";

import { FilterChip, type TFn } from "./filter-primitives";

interface FilterBarProps<T> {
  defs: FilterDef<T>[];
  /** Item universe — only needed to derive options for `source: "data"` groups. */
  items?: T[];
  state: FilterState;
  onChange: (id: string, value: FilterValue) => void;
  onReset?: () => void;
  t: TFn;
  className?: string;
}

/** Horizontal filter bar — a labeled row per def. Compact (no counts); pairs with a top-of-list layout. */
export function FilterBar<T>({ defs, items = [], state, onChange, onReset, t, className }: FilterBarProps<T>) {
  return (
    <div className={cn("bg-card border-border flex flex-col gap-3 rounded-lg border px-4 py-3.5", className)}>
      {defs.map((def) => (
        <div key={def.id} className="flex flex-wrap items-center gap-2.5">
          <span className="text-muted-foreground w-16 shrink-0 text-xs">{t(def.labelKey)}</span>
          <BarGroup def={def} items={items} state={state} onChange={onChange} t={t} />
        </div>
      ))}
      {onReset ? (
        <div className="flex">
          <button
            type="button"
            onClick={onReset}
            className="text-muted-foreground ml-auto cursor-pointer border-none bg-transparent text-xs"
          >
            {t("filter.reset")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function BarGroup<T>({
  def,
  items,
  state,
  onChange,
  t,
}: {
  def: FilterDef<T>;
  items: T[];
  state: FilterState;
  onChange: (id: string, value: FilterValue) => void;
  t: TFn;
}) {
  const label = (o: { id: string; labelKey?: string }) => (o.labelKey ? t(o.labelKey) : o.id);

  switch (def.kind) {
    case "enum": {
      const selected = typeof state[def.id] === "string" ? (state[def.id] as string) : "all";
      const pick = (v: string) => onChange(def.id, selected === v ? "all" : v);
      return (
        <>
          {def.allLabelKey ? (
            <FilterChip on={selected === "all"} onClick={() => onChange(def.id, "all")}>
              {t(def.allLabelKey)}
            </FilterChip>
          ) : null}
          {resolveOptions(def, items).map((o) => (
            <FilterChip key={o.id} on={selected === o.id} onClick={() => pick(o.id)}>
              {label(o)}
            </FilterChip>
          ))}
        </>
      );
    }

    case "multi": {
      const selected = Array.isArray(state[def.id]) ? (state[def.id] as string[]) : [];
      const toggle = (v: string) =>
        onChange(def.id, selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
      return (
        <>
          {resolveOptions(def, items).map((o) => (
            <FilterChip key={o.id} on={selected.includes(o.id)} onClick={() => toggle(o.id)}>
              {label(o)}
            </FilterChip>
          ))}
        </>
      );
    }

    case "range": {
      const selected = typeof state[def.id] === "string" ? (state[def.id] as string) : "all";
      return (
        <>
          {def.allLabelKey ? (
            <FilterChip on={selected === "all"} onClick={() => onChange(def.id, "all")}>
              {t(def.allLabelKey)}
            </FilterChip>
          ) : null}
          {def.buckets.map((b) => (
            <FilterChip key={b.id} on={selected === b.id} onClick={() => onChange(def.id, b.id)}>
              {t(b.labelKey)}
            </FilterChip>
          ))}
        </>
      );
    }

    case "min": {
      const value = typeof state[def.id] === "number" ? (state[def.id] as number) : def.min;
      return (
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={def.min}
            max={def.max}
            step={def.step ?? 1}
            value={value}
            onChange={(e) => onChange(def.id, Number(e.target.value))}
            className="accent-primary w-[180px]"
          />
          <span className="text-muted-foreground text-xs tabular-nums">≥ {value}</span>
        </div>
      );
    }

    case "toggle": {
      const on = state[def.id] === true;
      return (
        <FilterChip on={on} onClick={() => onChange(def.id, !on)}>
          {def.allLabelKey ? t(def.allLabelKey) : t(def.labelKey)}
        </FilterChip>
      );
    }
  }
}
