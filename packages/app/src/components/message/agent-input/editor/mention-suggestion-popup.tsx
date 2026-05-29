import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";

export interface MentionItem {
  id: string;
  slug: string;
  name: string;
  avatar?: string | null;
}

function rankMentions(items: MentionItem[], query: string): MentionItem[] {
  if (!query) return items.slice(0, 6);
  const q = query.toLowerCase();
  const matched: MentionItem[] = [];
  for (const it of items) {
    if (it.slug.toLowerCase().includes(q) || it.name.toLowerCase().includes(q)) {
      matched.push(it);
    }
  }
  return matched.slice(0, 6);
}

export interface MentionSuggestionPopupRef {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export interface MentionSuggestionPopupProps {
  query: string;
  onCommand: (slug: string) => void;
  /**
   * Returns current mentionable items. Called on each popup render so the
   * list stays in sync with chat's channel-members state without rebuilding
   * the editor.
   */
  getItems: () => MentionItem[];
}

export const MentionSuggestionPopup = forwardRef<MentionSuggestionPopupRef, MentionSuggestionPopupProps>(
  function MentionSuggestionPopup({ query, onCommand, getItems }, ref) {
    const items = getItems();
    const matches = useMemo(() => rankMentions(items, query), [items, query]);

    const [highlight, setHighlight] = useState(0);
    const listRef = useRef<HTMLUListElement | null>(null);

    useEffect(() => {
      setHighlight(0);
    }, [matches.map((m) => m.id).join("|")]);

    useEffect(() => {
      const list = listRef.current;
      if (!list) return;
      (list.children[highlight] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
    }, [highlight]);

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
            onCommand(picked.slug);
            return true;
          }
          if (event.key === "Tab" && matches.length > 0) {
            const picked = matches[highlight] ?? matches[0];
            onCommand(picked.slug);
            return true;
          }
          return false;
        },
      }),
      [matches, highlight, onCommand],
    );

    if (matches.length === 0) {
      return (
        <div className="border-border bg-popover text-popover-foreground w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border shadow-lg">
          <div className="text-muted-foreground px-3 py-3 text-xs">
            {items.length === 0 ? "No agents available" : `No agent matches @${query}`}
          </div>
        </div>
      );
    }

    return (
      <div className="border-border bg-popover text-popover-foreground w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border shadow-lg">
        <ul ref={listRef} role="listbox" className="max-h-64 overflow-y-auto py-1">
          {matches.map((m, i) => {
            const selected = i === highlight;
            return (
              <li
                key={m.id}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setHighlight(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onCommand(m.slug);
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm transition-colors",
                  selected ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                )}
              >
                <AgentAvatar size="sm" name={m.name} avatar={m.avatar ?? null} />
                <div className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-xs font-medium">{m.name}</span>
                  <span className="text-muted-foreground truncate text-[11px]">@{m.slug}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  },
);
