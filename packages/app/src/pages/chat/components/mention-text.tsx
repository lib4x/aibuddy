import { Fragment, useMemo } from "react";

import type { ChatSender } from "@zapvol/common";

import { cn } from "@/lib/utils";

import { useChatContext } from "../chat-context";

const MENTION_PATTERN = /(?<=^|\s)@([a-z0-9][a-z0-9_-]*)/gi;

interface Segment {
  type: "text" | "mention";
  text: string;
  /** When type=mention and slug resolved to an agent, this carries the agent. */
  agent?: ChatSender;
}

function splitMentions(text: string, agentMembers: ChatSender[]): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const at = match.index ?? 0;
    if (at > cursor) {
      segments.push({ type: "text", text: text.slice(cursor, at) });
    }
    const slug = match[1].toLowerCase();
    const agent = agentMembers.find((m) => m.slug?.toLowerCase() === slug);
    segments.push({ type: "mention", text: match[0], agent });
    cursor = at + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ type: "text", text: text.slice(cursor) });
  }
  return segments;
}

/**
 * Renders text with `@slug` mentions inline-styled as chips when the slug
 * matches a current channel member. Unknown slugs render as plain text so
 * stale mentions degrade gracefully.
 */
export function MentionText({ text, className }: { text: string; className?: string }) {
  const { agentMembers } = useChatContext();
  const segments = useMemo(() => splitMentions(text, agentMembers), [text, agentMembers]);

  return (
    <span className={cn("text-sm leading-relaxed whitespace-pre-wrap", className)}>
      {segments.map((seg, i) => {
        if (seg.type === "text") return <Fragment key={i}>{seg.text}</Fragment>;
        if (!seg.agent) return <Fragment key={i}>{seg.text}</Fragment>;
        return (
          <span
            key={i}
            className="bg-primary/10 text-primary rounded px-1 py-0.5 text-[0.95em] font-medium"
            title={seg.agent.name ?? undefined}
          >
            @{seg.agent.slug}
          </span>
        );
      })}
    </span>
  );
}

/** Test whether a string contains at least one mention pattern. */
export function hasMention(text: string): boolean {
  MENTION_PATTERN.lastIndex = 0;
  return MENTION_PATTERN.test(text);
}
