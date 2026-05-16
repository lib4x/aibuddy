import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { extractToolName, type ChannelMember } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { useChannelMembers } from "@/hooks/queries/use-chat";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { useChatContext } from "../chat-context";

// Cap the auto-grow at ~10 lines (line-height ≈ 22px). Past this, the textarea
// scrolls internally instead of pushing the whole compose box up.
const TEXTAREA_MAX_HEIGHT = 220;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SLUG_CHARS = /[a-z0-9_-]/i;
const MENTION_TOKEN = /(?:^|\s)@([a-z0-9][a-z0-9_-]*)/i;

interface MentionTrigger {
  /** Index of `@` in the textarea value */
  start: number;
  /** Cursor position (exclusive end of partial slug) */
  end: number;
  /** Partial slug typed so far (without `@`) */
  query: string;
}

/** Find an active `@xxx` trigger anchored at cursor in the input value. */
function findMentionTrigger(value: string, cursor: number): MentionTrigger | null {
  const before = value.slice(0, cursor);
  // Walk backward from cursor until we hit a non-slug char or whitespace.
  let i = cursor - 1;
  while (i >= 0 && SLUG_CHARS.test(value[i])) i--;
  if (i < 0 || value[i] !== "@") return null;
  // The `@` must be at start of input OR follow whitespace.
  if (i > 0 && !/\s/.test(value[i - 1])) return null;
  const query = before.slice(i + 1);
  return { start: i, end: cursor, query };
}

/** Extract the first agent mention from message content. */
function extractMentionedAgentId(content: string, agentMembers: ChannelMember[]): string | undefined {
  const match = content.match(MENTION_TOKEN);
  if (!match) return undefined;
  const slug = match[1].toLowerCase();
  const agent = agentMembers.find((m) => m.type === "agent" && m.slug?.toLowerCase() === slug);
  return agent?.id;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MessageInput() {
  const { t } = useTranslation("chat");
  const { conversation, conversationId, sendMessage, isStreaming, abort, hitlToolPart, hitlMessageId, addToolOutput } =
    useChatContext();
  const isChannel = conversation?.type === "channel";
  const { data: members = [] } = useChannelMembers(isChannel ? conversationId : "");
  const agentMembers = useMemo(() => members.filter((m): m is ChannelMember => m.type === "agent"), [members]);

  const [content, setContent] = useState("");
  const [mention, setMention] = useState<MentionTrigger | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Reset on conversation change
  useEffect(() => {
    setContent("");
    setMention(null);
    setTimeout(() => inputRef.current?.focus());
  }, [conversationId]);

  // Auto-grow textarea height to match content, capped at TEXTAREA_MAX_HEIGHT.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > TEXTAREA_MAX_HEIGHT ? "auto" : "hidden";
  }, [content]);

  const filteredAgents = useMemo(() => {
    if (!mention || !isChannel) return [];
    const q = mention.query.toLowerCase();
    return agentMembers
      .filter((a) => {
        if (!q) return true;
        return a.slug?.toLowerCase().includes(q) || a.name?.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [agentMembers, mention, isChannel]);

  // Keep highlight within bounds when filter changes
  useEffect(() => {
    if (highlightIdx >= filteredAgents.length) setHighlightIdx(0);
  }, [filteredAgents.length, highlightIdx]);

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setContent(value);
    if (!isChannel) {
      setMention(null);
      return;
    }
    const cursor = e.target.selectionStart ?? value.length;
    setMention(findMentionTrigger(value, cursor));
    setHighlightIdx(0);
  };

  const insertMention = (agent: ChannelMember) => {
    if (!mention || !agent.slug) return;
    const next = content.slice(0, mention.start) + `@${agent.slug} ` + content.slice(mention.end);
    setContent(next);
    setMention(null);
    // Restore focus + cursor after the inserted slug
    const newCursor = mention.start + agent.slug.length + 2;
    queueMicrotask(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(newCursor, newCursor);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Escape closes popover regardless of result count
    if (mention && e.key === "Escape") {
      e.preventDefault();
      setMention(null);
      return;
    }

    // Mention popover keyboard nav (only when there's something to navigate)
    if (mention && filteredAgents.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightIdx((i) => (i + 1) % filteredAgents.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightIdx((i) => (i - 1 + filteredAgents.length) % filteredAgents.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const target = filteredAgents[highlightIdx];
        if (target) insertMention(target);
        return;
      }
    }

    // Slack-style: Enter sends, Shift+Enter inserts a newline.
    // `isComposing` skips IME mid-composition (Chinese/Japanese keyboards).
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitMessage();
    }
  };

  const submitMessage = () => {
    const trimmed = content.trim();
    if (!trimmed || isStreaming) return;
    const agentId = isChannel ? extractMentionedAgentId(trimmed, members) : undefined;
    sendMessage(trimmed, agentId);
    setContent("");
    setMention(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitMessage();
  };

  // Show popover whenever an `@` trigger is active in a channel — even when
  // there are no matches, so user gets clear feedback (vs. silent nothing).
  const showPopover = mention !== null && isChannel;

  // HITL takeover — when the last agent message has an awaitsUser tool call
  // at `input-available`, the corresponding tool config's `inputControl`
  // replaces the textarea entirely. Tools without `inputControl` (e.g.
  // `confirm`) keep their form embedded in the message stream; in that
  // case we only disable the textarea here.
  const hitlToolName = hitlToolPart ? extractToolName(hitlToolPart.type) : null;
  const hitlConfig = hitlToolName ? clientToolConfigs[hitlToolName] : undefined;
  const InputControl = hitlConfig?.inputControl;
  const hitlActive = !!hitlToolPart;

  if (hitlToolPart && InputControl && hitlMessageId) {
    return (
      <div className="relative shrink-0 px-4 pt-2 pb-2">
        <div className="mx-auto max-w-5xl">
          <ToolViewProvider displayMode="hitl">
            <InputControl
              part={hitlToolPart}
              addToolOutput={async ({ toolCallId, output }) => {
                addToolOutput(hitlMessageId, toolCallId, output);
              }}
            />
          </ToolViewProvider>
        </div>
      </div>
    );
  }

  return (
    <div className="relative shrink-0 px-4 pt-2 pb-2">
      {showPopover && (
        <div className="pointer-events-none absolute right-4 bottom-full left-4 z-10 mx-auto mb-1 flex max-w-5xl">
          <div className="bg-popover text-popover-foreground pointer-events-auto w-72 rounded-md border shadow-md">
            <p className="text-muted-foreground border-b px-3 py-1.5 text-[10px] tracking-wider uppercase">
              {t("input.mentionAgent")}
            </p>
            {filteredAgents.length === 0 ? (
              <p className="text-muted-foreground px-3 py-3 text-xs">
                {agentMembers.length === 0 ? t("input.mentionNoAgents") : t("input.mentionNoMatch")}
              </p>
            ) : (
              <ul className="max-h-60 overflow-y-auto py-1">
                {filteredAgents.map((agent, idx) => (
                  <li key={agent.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        insertMention(agent);
                      }}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      className={cn(
                        "flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors",
                        idx === highlightIdx ? "bg-accent" : "hover:bg-muted",
                      )}
                    >
                      <AgentAvatar size="sm" name={agent.name ?? "?"} avatar={agent.avatar} />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-xs font-medium">{agent.name}</span>
                        <span className="text-muted-foreground truncate text-[11px]">@{agent.slug}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        autoComplete="off"
        className="bg-background focus-within:border-ring/40 mx-auto flex max-w-5xl flex-col rounded-xl border shadow-sm transition-shadow focus-within:shadow-md"
      >
        <textarea
          ref={inputRef}
          value={content}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          disabled={isStreaming || hitlActive}
          rows={1}
          aria-label={t("input.writeMessage")}
          className="placeholder:text-muted-foreground w-full resize-none border-0 bg-transparent px-3 pt-3 pb-1 text-sm leading-[1.5] outline-none disabled:opacity-60"
          placeholder={
            hitlActive
              ? t("input.respondInline")
              : isStreaming
                ? t("input.agentThinking")
                : isChannel
                  ? t("input.writeMessageChannel")
                  : t("input.writeMessage")
          }
        />
        <div className="flex items-center justify-between gap-1 px-1.5 pb-1.5">
          <div className="flex items-center gap-0.5">
            <Button variant="ghost" size="icon" type="button" className="text-muted-foreground size-8 rounded-md">
              <Icon icon="mdi:paperclip" className="size-4.5" />
            </Button>
            <Button variant="ghost" size="icon" type="button" className="text-muted-foreground size-8 rounded-md">
              <Icon icon="mdi:emoticon-outline" className="size-4.5" />
            </Button>
          </div>
          {isStreaming ? (
            <Button type="button" size="icon" variant="destructive" className="size-8 rounded-md" onClick={abort}>
              <Icon icon="mdi:stop" className="size-4" />
            </Button>
          ) : (
            <Button type="submit" size="icon" className="size-8 rounded-md" disabled={!content.trim()}>
              <Icon icon="mdi:send-variant" className="size-4" />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
