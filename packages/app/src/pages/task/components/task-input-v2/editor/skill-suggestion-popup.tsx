import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { useAvailableSkills } from "@/hooks/queries/use-skill";

// ─────────────────────────────────────────────
// Filtering — replicates `rankSkills` from v1's skill-slash-picker.
// Kept inline to honour the "zero modification of existing v1 code" rule;
// migrate to a shared util only if a third consumer appears.
// ─────────────────────────────────────────────

function rankSkills(skills: readonly Skill[], query: string): Skill[] {
  if (!query) return skills.slice(0, 8);
  const q = query.toLowerCase();
  const exact: Skill[] = [];
  const prefix: Skill[] = [];
  const contains: Skill[] = [];
  for (const s of skills) {
    const n = s.name.toLowerCase();
    if (n === q) exact.push(s);
    else if (n.startsWith(q)) prefix.push(s);
    else if (n.includes(q)) contains.push(s);
  }
  return [...exact, ...prefix, ...contains].slice(0, 8);
}

// ─────────────────────────────────────────────
// Inline pieces — kept close to the popup since they have no other consumer
// ─────────────────────────────────────────────

function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "border-border/60 bg-background/40 text-muted-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center",
        "rounded-[3px] border px-1 font-mono text-[10px] leading-none",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

function SourcePill({ source }: { source: Skill["source"] }) {
  if (source === "system") return null;
  return (
    <span
      className={cn(
        "shrink-0 rounded-[3px] px-1 py-px font-mono text-[9px] leading-none uppercase",
        source === "user" ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-violet-500/10 text-violet-500",
      )}
    >
      {source}
    </span>
  );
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
    const { t } = useTranslation("task");
    const { list: skills } = useAvailableSkills();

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

    // Imperative handle for suggestion onKeyDown — TipTap suggestion plugin
    // forwards editor keystrokes here so the popup can claim Arrow/Enter
    // without us needing a document-level capture listener.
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
          if (event.key === "Escape") {
            // Suggestion plugin closes itself on Escape; return false so the
            // editor still sees the key (it'll just clear the `/` query).
            return false;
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
          "border-primary/10 bg-popover text-popover-foreground w-72 max-w-[calc(100vw-2rem)]",
          "overflow-hidden rounded-md border p-0 shadow-lg",
        )}
      >
        <div className="border-primary/8 bg-background/60 flex items-center gap-2 border-b px-3 py-2.5">
          <Sparkles className="text-primary/70 size-3.5 shrink-0" aria-hidden />
          <span className="text-muted-foreground/90 text-[11px] font-medium tracking-[0.08em] uppercase">
            {t("input.skillPicker.title")}
          </span>
          {matches.length > 0 && (
            <span className="text-muted-foreground/60 ml-auto text-[11px] tabular-nums">
              {hasQuery
                ? t("input.skillPicker.matchCount", { count: matches.length })
                : t("input.skillPicker.totalCount", { count: matches.length })}
            </span>
          )}
        </div>

        {matches.length === 0 ? (
          <div className="px-3 py-3 text-xs">
            <div className="text-muted-foreground">
              {hasQuery ? t("input.skillPicker.noMatch", { query: `/${query}` }) : t("input.skillPicker.empty")}
            </div>
            <div className="text-muted-foreground/60 mt-0.5 text-[11px]">{t("input.skillPicker.hint")}</div>
          </div>
        ) : (
          <ul
            ref={listRef}
            role="listbox"
            aria-label={t("input.skillPicker.title")}
            className="max-h-64 overflow-y-auto py-1"
          >
            {matches.map((s, i) => {
              const selected = i === highlight;
              return (
                <li
                  key={`${s.source}:${s.name}`}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHighlight(i)}
                  // Use onMouseDown so we commit BEFORE the editor blurs —
                  // onClick fires after the row receives focus, which can
                  // dismiss the suggestion plugin prematurely.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onCommand(s.name);
                  }}
                  className={cn(
                    "group flex cursor-pointer items-center gap-3 px-3 py-2 transition-colors",
                    selected
                      ? "bg-primary/8 text-foreground"
                      : "text-foreground/85 hover:bg-primary/5 hover:text-foreground",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span
                      className={cn(
                        "shrink-0 font-mono text-[13px] tabular-nums transition-colors",
                        selected ? "text-primary" : "text-primary/75",
                      )}
                    >
                      /{s.name}
                    </span>
                    <span className="text-muted-foreground/80 line-clamp-1 text-xs">{s.description}</span>
                  </div>

                  {selected ? (
                    <Kbd className="bg-primary/10 border-primary/25 text-primary/80 shrink-0">
                      <CornerDownLeft className="size-2.5" />
                    </Kbd>
                  ) : (
                    <SourcePill source={s.source} />
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div className="border-primary/10 text-muted-foreground/70 bg-background/40 flex items-center gap-3.5 border-t px-3 py-2 text-[11px]">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span>{t("input.skillPicker.kbd.navigate")}</span>
          </span>
          <span className="flex items-center gap-1">
            <Kbd>
              <CornerDownLeft className="size-3" />
            </Kbd>
            <span>{t("input.skillPicker.kbd.select")}</span>
          </span>
          <span className="flex items-center gap-1">
            <Kbd>esc</Kbd>
            <span>{t("input.skillPicker.kbd.cancel")}</span>
          </span>
        </div>
      </div>
    );
  },
);
