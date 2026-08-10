import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Box } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { useAvailableSkills } from "@/hooks/queries/use-skill";

// ─────────────────────────────────────────────
// Filtering — no query shows the full alphabetical list (scrollable); a query
// ranks exact > prefix > contains. Matches the reference picker (image 1).
// ─────────────────────────────────────────────

function rankSkills(skills: readonly Skill[], query: string): Skill[] {
  const sorted = [...skills].sort((a, b) => a.name.localeCompare(b.name));
  if (!query) return sorted;
  const q = query.toLowerCase();
  const exact: Skill[] = [];
  const prefix: Skill[] = [];
  const contains: Skill[] = [];
  for (const s of sorted) {
    const n = s.name.toLowerCase();
    if (n === q) exact.push(s);
    else if (n.startsWith(q)) prefix.push(s);
    else if (n.includes(q)) contains.push(s);
  }
  return [...exact, ...prefix, ...contains];
}

// ─────────────────────────────────────────────
// Popup API — imperatively driven by tiptap suggestion lifecycle
// ─────────────────────────────────────────────

export interface SkillSuggestionPopupRef {
  /** ↑↓Enter from the editor (suggestion onKeyDown). Returns true if handled. */
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export interface SkillSuggestionPopupProps {
  /** Current query string after `/` (without leading slash). */
  query: string;
  /** Called with the picked skill name on Enter / row click. */
  onCommand: (name: string) => void;
}

export const SkillSuggestionPopup = forwardRef<SkillSuggestionPopupRef, SkillSuggestionPopupProps>(
  function SkillSuggestionPopup({ query, onCommand }, ref) {
    const { t, i18n } = useTranslation("task");
    const { list: skills } = useAvailableSkills();
    const isZh = i18n.language.startsWith("zh");

    const matches = useMemo(() => rankSkills(skills, query), [skills, query]);

    const [highlight, setHighlight] = useState(0);
    const listRef = useRef<HTMLUListElement | null>(null);

    // Reset highlight when match set changes.
    useEffect(() => {
      setHighlight(0);
    }, [matches.map((m) => m.name).join("|")]);

    // Keep highlighted row in view.
    useEffect(() => {
      const list = listRef.current;
      if (!list) return;
      (list.children[highlight] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
    }, [highlight]);

    // Imperative handle for suggestion onKeyDown — TipTap forwards editor
    // keystrokes here so the popup can claim Arrow/Enter.
    useImperativeHandle(
      ref,
      () => ({
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "ArrowDown" && matches.length > 0) {
            setHighlight((i) => (i + 1) % matches.length);
            return true;
          }
          if (event.key === "ArrowUp" && matches.length > 0) {
            setHighlight((i) => (i - 1 + matches.length) % matches.length);
            return true;
          }
          if (event.key === "Enter" && matches.length > 0) {
            const picked = matches[highlight] ?? matches[0];
            onCommand(picked.name);
            return true;
          }
          return false;
        },
      }),
      [matches, highlight, onCommand],
    );

    const hasQuery = query.length > 0;

    return (
      <div
        className={cn(
          "bg-popover text-popover-foreground w-[34rem] max-w-[calc(100vw-2rem)]",
          "overflow-hidden rounded-xl border shadow-lg",
        )}
      >
        <div className="text-muted-foreground px-3 pt-3 pb-1 text-sm">{t("input.skillPicker.title")}</div>

        {matches.length === 0 ? (
          <div className="px-3 py-3 text-xs">
            <div className="text-muted-foreground">
              {hasQuery ? t("input.skillPicker.noMatch", { query: `/${query}` }) : t("input.skillPicker.empty")}
            </div>
          </div>
        ) : (
          <ul
            ref={listRef}
            role="listbox"
            aria-label={t("input.skillPicker.title")}
            className="max-h-80 overflow-y-auto p-1"
          >
            {matches.map((s, i) => {
              const selected = i === highlight;
              return (
                <li
                  key={`${s.source}:${s.name}`}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHighlight(i)}
                  // onMouseDown so we commit BEFORE the editor blurs.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onCommand(s.name);
                  }}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors",
                    selected ? "bg-muted" : "hover:bg-muted/60",
                  )}
                >
                  <Box className="text-muted-foreground size-4 shrink-0" aria-hidden />
                  <span className="text-foreground shrink-0 text-sm font-medium">{s.name}</span>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">{s.description}</span>
                  <span className="text-muted-foreground/70 shrink-0 text-xs">
                    {t(`input.skillPicker.source.${s.source}`, { defaultValue: s.source })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  },
);
