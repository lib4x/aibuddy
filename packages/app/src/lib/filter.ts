/**
 * Declarative list-filter kit — the structured replacement for hand-wired filter
 * state + predicates + facet counts duplicated across list pages (talent pool,
 * opportunity radar).
 *
 * A filter is DATA: one `FilterDef` of a known `kind`. This module derives the
 * three jobs every filtered list needs — compose a predicate, resolve options,
 * count facets — from that data. UI (FilterRail / FilterBar) renders the same
 * defs; adding a filter is one array entry, not edits across five places.
 *
 * Search stays a page concern (it lives in a toolbar, not a filter group): pass an
 * already-search-narrowed `items` universe in, and this operates over it.
 */

export type FilterValue = string | string[] | number | boolean;
/** Keyed by `FilterDef.id`. `"all"` (enum/range) / `[]` (multi) / `def.min` (min) / `false` (toggle) = off. */
export type FilterState = Record<string, FilterValue>;

export interface FilterOption {
  /** Stable value; also the raw value compared against `def.get(item)` for enum/multi. */
  id: string;
  /** i18n key; when omitted the `id` is shown verbatim (e.g. a derived city name). */
  labelKey?: string;
}

interface DefBase {
  /** State key + conventional i18n subkey. */
  id: string;
  /** i18n key for the group heading. */
  labelKey: string;
  /** i18n key for the "any/all" reset option; omit to make the group toggle-off-only. */
  allLabelKey?: string;
}

/** Pick one value from a set — `"all"` means off. */
export interface EnumFilterDef<T> extends DefBase {
  kind: "enum";
  get: (i: T) => string | undefined;
  /** `eq` (default) exact match; `includes` for substring fields (e.g. industry). */
  match?: "eq" | "includes";
  /** `"data"` derives unique values (with counts) from the items; or a fixed option list. */
  source: "data" | FilterOption[];
  /** Rail rendering hint. `list` shows counts; `chips` is compact. Default `list`. */
  render?: "list" | "chips";
}

/** Pick many values — `[]` means off. */
export interface MultiFilterDef<T> extends DefBase {
  kind: "multi";
  get: (i: T) => string | undefined;
  source: "data" | FilterOption[];
}

/** Pick one static bucket over a numeric field — `"all"` means off. */
export interface RangeFilterDef<T> extends DefBase {
  kind: "range";
  get: (i: T) => number | undefined;
  buckets: { id: string; labelKey: string; test: (n: number) => boolean }[];
}

/** A `>=` threshold (slider). Off when the value equals `min`. */
export interface MinFilterDef<T> extends DefBase {
  kind: "min";
  get: (i: T) => number;
  min: number;
  max: number;
  step?: number;
}

/** A boolean switch — off when `false`. */
export interface ToggleFilterDef<T> extends DefBase {
  kind: "toggle";
  test: (i: T, on: boolean) => boolean;
}

export type FilterDef<T> =
  | EnumFilterDef<T>
  | MultiFilterDef<T>
  | RangeFilterDef<T>
  | MinFilterDef<T>
  | ToggleFilterDef<T>;

/** The empty (nothing-selected) state for a def set. */
export function initialFilterState<T>(defs: FilterDef<T>[]): FilterState {
  const state: FilterState = {};
  for (const def of defs) {
    state[def.id] = def.kind === "multi" ? [] : def.kind === "min" ? def.min : def.kind === "toggle" ? false : "all";
  }
  return state;
}

function enumHit<T>(def: EnumFilterDef<T>, item: T, value: string): boolean {
  const iv = def.get(item);
  if (iv == null) return false;
  return def.match === "includes" ? iv.includes(value) : iv === value;
}

/** Does `item` pass every active filter — optionally skipping one axis (for facet counts). */
export function passesFilters<T>(item: T, defs: FilterDef<T>[], state: FilterState, skipId?: string): boolean {
  for (const def of defs) {
    if (def.id === skipId) continue;
    const v = state[def.id];
    switch (def.kind) {
      case "enum": {
        if (typeof v === "string" && v !== "all" && !enumHit(def, item, v)) return false;
        break;
      }
      case "multi": {
        const arr = Array.isArray(v) ? v : [];
        if (arr.length) {
          const iv = def.get(item);
          if (iv == null || !arr.includes(iv)) return false;
        }
        break;
      }
      case "range": {
        if (typeof v === "string" && v !== "all") {
          const bucket = def.buckets.find((b) => b.id === v);
          const n = def.get(item);
          if (n == null || !bucket || !bucket.test(n)) return false;
        }
        break;
      }
      case "min": {
        const threshold = typeof v === "number" ? v : def.min;
        if (def.get(item) < threshold) return false;
        break;
      }
      case "toggle": {
        if (v === true && !def.test(item, true)) return false;
        break;
      }
    }
  }
  return true;
}

export function selectByFilters<T>(items: T[], defs: FilterDef<T>[], state: FilterState): T[] {
  return items.filter((i) => passesFilters(i, defs, state));
}

/** Options for an enum/multi group: the fixed list, or unique values derived from the items. */
export function resolveOptions<T>(def: EnumFilterDef<T> | MultiFilterDef<T>, items: T[]): FilterOption[] {
  if (def.source !== "data") return def.source;
  const seen = new Set<string>();
  for (const i of items) {
    const v = def.get(i);
    if (v != null) seen.add(v);
  }
  return [...seen].map((id) => ({ id }));
}

export interface FacetCounts {
  /** Items passing every OTHER active axis — the count behind the "any/all" option. */
  total: number;
  /** Per-option count, honoring this def's own match mode (eq / includes). */
  byOption: Map<string, number>;
}

/**
 * Live counts for one enum/multi group: how many items each option would yield
 * given the OTHER active filters (this axis excluded, so its own selection never
 * zeroes out the sibling options).
 */
export function facetCounts<T>(
  def: EnumFilterDef<T> | MultiFilterDef<T>,
  defs: FilterDef<T>[],
  state: FilterState,
  items: T[],
): FacetCounts {
  const base = items.filter((i) => passesFilters(i, defs, state, def.id));
  const includes = def.kind === "enum" && def.match === "includes";
  const byOption = new Map<string, number>();
  for (const opt of resolveOptions(def, items)) {
    let n = 0;
    for (const i of base) {
      const iv = def.get(i);
      if (iv != null && (includes ? iv.includes(opt.id) : iv === opt.id)) n++;
    }
    byOption.set(opt.id, n);
  }
  return { total: base.length, byOption };
}
