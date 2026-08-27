import { facetCounts, resolveOptions, type FilterDef, type FilterState, type FilterValue } from "@/lib/filter";
import { cn } from "@/lib/utils";

import { FacetRow, FilterChip, type TFn } from "./filter-primitives";

interface FilterRailProps<T> {
  /** Defs to render in the rail (a subset of `allDefs` is fine — e.g. intent lives in the toolbar). */
  defs: FilterDef<T>[];
  /** Every active axis, for count math. Defaults to `defs`. */
  allDefs?: FilterDef<T>[];
  state: FilterState;
  /** The (already search-narrowed) item universe counts are computed against. */
  items: T[];
  onChange: (id: string, value: FilterValue) => void;
  t: TFn;
  className?: string;
}

/** Vertical filter rail — a section per def, dispatched by kind. */
export function FilterRail<T>({ defs, allDefs = defs, state, items, onChange, t, className }: FilterRailProps<T>) {
  return (
    <aside className={cn("bg-card border-border rounded-xl border", className)}>
      {defs.map((def) => (
        <section key={def.id} className="border-border/60 border-b p-4 last:border-b-0">
          <h4 className="text-muted-foreground/70 mb-2.5 text-xs font-semibold tracking-wider uppercase">
            {t(def.labelKey)}
          </h4>
          <RailGroup def={def} allDefs={allDefs} state={state} items={items} onChange={onChange} t={t} />
        </section>
      ))}
    </aside>
  );
}

function RailGroup<T>({
  def,
  allDefs,
  state,
  items,
  onChange,
  t,
}: {
  def: FilterDef<T>;
  allDefs: FilterDef<T>[];
  state: FilterState;
  items: T[];
  onChange: (id: string, value: FilterValue) => void;
  t: TFn;
}) {
  const label = (o: { id: string; labelKey?: string }) => (o.labelKey ? t(o.labelKey) : o.id);

  switch (def.kind) {
    case "enum": {
      const selected = typeof state[def.id] === "string" ? (state[def.id] as string) : "all";
      const { total, byOption } = facetCounts(def, allDefs, state, items);
      const options = resolveOptions(def, items);
      // Derived (data) options rank by count; fixed lists keep their authored order.
      if (def.source === "data") options.sort((a, b) => (byOption.get(b.id) ?? 0) - (byOption.get(a.id) ?? 0));
      const pick = (v: string) => onChange(def.id, selected === v ? "all" : v);

      if (def.render === "chips") {
        return (
          <div className="flex flex-wrap gap-1.5">
            {def.allLabelKey ? (
              <FilterChip on={selected === "all"} onClick={() => onChange(def.id, "all")}>
                {t(def.allLabelKey)}
              </FilterChip>
            ) : null}
            {options.map((o) => (
              <FilterChip key={o.id} on={selected === o.id} onClick={() => pick(o.id)}>
                {label(o)}
              </FilterChip>
            ))}
          </div>
        );
      }
      return (
        <>
          {def.allLabelKey ? (
            <FacetRow
              on={selected === "all"}
              label={t(def.allLabelKey)}
              count={total}
              onClick={() => onChange(def.id, "all")}
            />
          ) : null}
          {options.map((o) => (
            <FacetRow
              key={o.id}
              on={selected === o.id}
              label={label(o)}
              count={byOption.get(o.id) ?? 0}
              onClick={() => pick(o.id)}
            />
          ))}
        </>
      );
    }

    case "multi": {
      const selected = Array.isArray(state[def.id]) ? (state[def.id] as string[]) : [];
      const options = resolveOptions(def, items);
      const toggle = (v: string) =>
        onChange(def.id, selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
      return (
        <div className="flex flex-wrap gap-1.5">
          {options.map((o) => (
            <FilterChip key={o.id} on={selected.includes(o.id)} onClick={() => toggle(o.id)}>
              {label(o)}
            </FilterChip>
          ))}
        </div>
      );
    }

    case "range": {
      const selected = typeof state[def.id] === "string" ? (state[def.id] as string) : "all";
      return (
        <div className="flex flex-wrap gap-1.5">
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
        </div>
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
            className="accent-primary flex-1"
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
