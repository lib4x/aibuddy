import { Fragment } from "react";

import { scanSkillSegments } from "@aibuddy/common";

import { MessageContent } from "@/components/ai-elements/message";

/**
 * Read-only timeline counterpart to the input editor's skill highlighting
 * (`editor/skill-chip-view.tsx`, `skill-slash-picker.tsx`).
 *
 * A user message that invoked `/skill-name` is persisted as RAW text with the
 * `/skill-name` token still in it (see `core/agent/inject-user-skills.ts`), so
 * without this it renders as flat slash prose in the task stream. Here we split
 * the leading `/skill` tokens back out and give them a subtle accent (primary
 * color + bold) so they read as invocations, not literal text.
 *
 * Wrapped in `MessageContent` so the user bubble keeps its right-aligned chrome
 * — the same wrapper the default text part (`message-part.tsx`) uses. Without it
 * the substituted content loses the bubble and drifts left.
 *
 * Parsing goes through `scanSkillSegments`, the single source of truth the
 * picker / mirror / server all derive from. It only recognizes LEADING `/word`
 * tokens (never mid-text or path-like `/etc/passwd`), so accenting every skill
 * segment is safe — no registry lookup needed. We intentionally do NOT gate on
 * the live skill list: that query isn't warm on the task page, and a display
 * accent shouldn't silently vanish when it's cold.
 */
export function SkillText({ text }: { text: string }) {
  const segments = scanSkillSegments(text);

  return (
    <MessageContent>
      <span className="text-sm leading-relaxed whitespace-pre-wrap">
        {segments.map((seg, i) => {
          if (seg.type === "text" || !seg.name) {
            return <Fragment key={i}>{seg.raw}</Fragment>;
          }
          // A skill segment's `raw` is `<lead ws>/<name><trail ws>`. Accent only
          // the `/name` glyphs; keep surrounding whitespace as plain text so the
          // prose stays spaced exactly as typed.
          const slashStart = seg.raw.indexOf("/");
          const lead = seg.raw.slice(0, slashStart);
          const token = seg.raw.slice(slashStart, slashStart + 1 + seg.name.length);
          const trail = seg.raw.slice(slashStart + 1 + seg.name.length);
          return (
            <Fragment key={i}>
              {lead}
              <span className="text-primary font-semibold">{token}</span>
              {trail}
            </Fragment>
          );
        })}
      </span>
    </MessageContent>
  );
}

/** Cheap gate for the message renderer — real resolution happens in SkillText. */
export function hasLeadingSkill(text: string): boolean {
  return text.trimStart().startsWith("/");
}
