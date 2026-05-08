import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { getSkillSlashState, scanSkillSegments, type Skill, type SkillSlashState } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { useTextareaElement } from "@/components/ai-elements/textarea-ref-context";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useAvailableSkills } from "@/hooks/queries/use-skill";
import { useInputText, useTaskUIActions } from "@/stores/task-ui-store";

// All token / slash-state parsing uses `@zapvol/common`'s `scanSkillSegments`
// as the single source of truth — what the picker filters against, what the
// mirror styles, and what the server activates are derived from the same
// segment stream. No file-local regex.

// ============================================================================
// Filtering / ranking
// ============================================================================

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

// ============================================================================
// Inline Kbd hint — `<kbd>` styled to match the rest of the picker chrome.
// ============================================================================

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

// ============================================================================
// Skill source pill — surfaces non-default origins (system is default).
// ============================================================================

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

// ============================================================================
// SkillInlineMirror — pixel-mirrored backdrop behind the textarea
// ============================================================================

function SkillInlineMirror() {
  const text = useInputText();
  const segments = useMemo(() => scanSkillSegments(text), [text]);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const textareaEl = useTextareaElement();

  // Registry-aware chip eligibility — share `useAvailableSkills` with the
  // picker so chip rendering and pick-list candidates can never drift.
  const { names: knownSkills } = useAvailableSkills();

  useLayoutEffect(() => {
    const el = mirrorRef.current;
    if (!el || !textareaEl) return;
    const onScroll = () => {
      el.scrollTop = textareaEl.scrollTop;
    };
    textareaEl.addEventListener("scroll", onScroll);
    return () => textareaEl.removeEventListener("scroll", onScroll);
  }, [textareaEl]);

  return (
    <div
      ref={mirrorRef}
      aria-hidden="true"
      className={cn(
        // ABOVE the textarea (z-10) — mirror is the only visible text layer.
        // `pointer-events-none` keeps caret/selection/IME on the textarea.
        "pointer-events-none absolute inset-0 z-10 overflow-hidden",
        // Box-model — must mirror Textarea exactly (px/py/font/leading).
        "px-3 py-2 text-base leading-[inherit] break-words whitespace-pre-wrap md:text-sm",
        "text-foreground",
      )}
    >
      {segments.map((seg, i) => {
        if (seg.type === "text") {
          return <span key={i}>{seg.raw}</span>;
        }
        // Unknown slash token (typo / partial query that doesn't yet match a
        // registered name) — render as plain text. The picker may still be
        // open via `getSkillSlashState` so the user can correct.
        if (!seg.name || !knownSkills.has(seg.name)) {
          return <span key={i}>{seg.raw}</span>;
        }
        // Valid registered name — Slack-style mention pill. Split leading
        // whitespace OUT of the chip so highlighting only paints the actual
        // `/<name>` glyphs.
        const slashStart = seg.raw.indexOf("/");
        const lead = seg.raw.slice(0, slashStart);
        const slash = seg.raw.slice(slashStart, slashStart + 1 + seg.name.length);
        const trail = seg.raw.slice(slashStart + 1 + seg.name.length);
        return (
          <Fragment key={i}>
            {lead && <span>{lead}</span>}
            <span className="bg-primary/12 text-primary rounded-[3px]">{slash}</span>
            {trail && <span>{trail}</span>}
          </Fragment>
        );
      })}
      {"​"}
    </div>
  );
}

// ============================================================================
// Picker — Radix Popover anchored to a phantom div spanning the textarea.
// Portaled to body, escapes the input shell's `overflow-hidden`, occupies
// ZERO layout space — opens / closes purely by `state.active` without
// shrinking surrounding content.
// ============================================================================

function SkillSlashPickerPopover({ state }: { state: SkillSlashState }) {
  const { t } = useTranslation("task");
  const { setInputText } = useTaskUIActions();
  const { list: skills } = useAvailableSkills();

  const matches = useMemo(() => {
    if (!state.active) return [];
    return rankSkills(skills, state.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skills, state.active, state.active && state.query]);

  const [highlight, setHighlight] = useState(0);
  const listRef = useRef<HTMLUListElement | null>(null);

  // Focus tracking — picker only opens while the textarea has focus, so
  // clicking elsewhere on the page dismisses it without us having to track
  // outside-clicks ourselves. `onPointerDown` preventDefault on PopoverContent
  // keeps the focus on the textarea even when the user clicks a row.
  const textareaEl = useTextareaElement();
  const [textareaFocused, setTextareaFocused] = useState(false);
  useLayoutEffect(() => {
    if (!textareaEl) return;
    setTextareaFocused(document.activeElement === textareaEl);
    const onFocus = () => setTextareaFocused(true);
    const onBlur = () => setTextareaFocused(false);
    textareaEl.addEventListener("focus", onFocus);
    textareaEl.addEventListener("blur", onBlur);
    return () => {
      textareaEl.removeEventListener("focus", onFocus);
      textareaEl.removeEventListener("blur", onBlur);
    };
  }, [textareaEl]);

  const isOpen = state.active && textareaFocused;

  // Reset highlight when match set changes.
  useEffect(() => {
    setHighlight(0);
  }, [matches.map((m) => m.name).join("|")]);

  // Keep the highlighted row in view inside max-h-64.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    (list.children[highlight] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  // Document-level keyboard nav — captured-phase so it preempts the textarea's
  // own keydown (Enter→submit must be intercepted while picker is open).
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" && matches.length > 0) {
        e.preventDefault();
        setHighlight((i) => (i + 1) % matches.length);
      } else if (e.key === "ArrowUp" && matches.length > 0) {
        e.preventDefault();
        setHighlight((i) => (i - 1 + matches.length) % matches.length);
      } else if (e.key === "Enter" && matches.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        commit(matches[highlight]?.name ?? matches[0].name);
      } else if (e.key === "Escape") {
        e.preventDefault();
        setInputText(state.active ? state.prefix : "");
      }
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", onKeyDown, { capture: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, matches, highlight, state]);

  function commit(name: string) {
    if (!state.active) return;
    setInputText(`${state.prefix}/${name} `);
  }

  return (
    <Popover open={isOpen} modal={false}>
      {/* Phantom anchor — fills the textarea's bounds via `inset-0` (parent
          is the relative wrapper around the textarea). Radix uses its
          getBoundingClientRect for positioning + width. */}
      <PopoverAnchor asChild>
        <div className="pointer-events-none absolute inset-0" aria-hidden />
      </PopoverAnchor>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        // Width matches the textarea (Radix exposes anchor width via this var).
        // Override default `w-72 p-4` from ui/popover.
        className={cn(
          "w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)]",
          "border-primary/10 overflow-hidden p-0 shadow-lg",
        )}
        // Don't steal focus from the textarea — user is still typing.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Click-on-row: prevent focus shifting away from textarea so blur
        // doesn't fire and prematurely close us mid-commit.
        onPointerDown={(e) => e.preventDefault()}
      >
        <PickerHeader count={matches.length} hasQuery={state.active && state.query.length > 0} />

        {matches.length === 0 ? (
          <PickerEmpty query={state.active ? state.query : ""} />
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
                  onClick={() => commit(s.name)}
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

        <PickerFooter />
      </PopoverContent>
    </Popover>
  );
}

// ─────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────

function PickerHeader({ count, hasQuery }: { count: number; hasQuery: boolean }) {
  const { t } = useTranslation("task");
  return (
    <div className="border-primary/8 bg-background/60 flex items-center gap-2 border-b px-3 py-2.5">
      <Sparkles className="text-primary/70 size-3.5 shrink-0" aria-hidden />
      <span className="text-muted-foreground/90 text-[11px] font-medium tracking-[0.08em] uppercase">
        {t("input.skillPicker.title")}
      </span>
      {count > 0 && (
        <span className="text-muted-foreground/60 ml-auto text-[11px] tabular-nums">
          {hasQuery ? t("input.skillPicker.matchCount", { count }) : t("input.skillPicker.totalCount", { count })}
        </span>
      )}
    </div>
  );
}

function PickerEmpty({ query }: { query: string }) {
  const { t } = useTranslation("task");
  return (
    <div className="px-3 py-3 text-xs">
      <div className="text-muted-foreground">
        {query ? t("input.skillPicker.noMatch", { query: `/${query}` }) : t("input.skillPicker.empty")}
      </div>
      <div className="text-muted-foreground/60 mt-0.5 text-[11px]">{t("input.skillPicker.hint")}</div>
    </div>
  );
}

function PickerFooter() {
  const { t } = useTranslation("task");
  return (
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
  );
}

// ============================================================================
// SkillInputOverlay — single component to drop into AgentInput's
// `textareaOverlay` slot. Mirror paints inline chip backgrounds; popover
// floats above without occupying layout space.
// ============================================================================

export function SkillInputOverlay() {
  const text = useInputText();
  const state = getSkillSlashState(text);
  return (
    <>
      <SkillInlineMirror />
      <SkillSlashPickerPopover state={state} />
    </>
  );
}
