import { useEffect, useMemo, useState } from "react";
import type { ChatStatus } from "ai";
import { useTranslation } from "react-i18next";

import { extractToolName, type ChannelMember } from "@aibuddy/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { AgentInput, type MentionItem } from "@/components/message/agent-input";
import { useChannelMembers } from "@/hooks/queries/use-chat";
import { usePendingComposeStore } from "@/stores/pending-compose-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { useChatContext } from "../chat-context";

// `(start | whitespace) + @ + slug` — picks the first agent mention from the
// trimmed text. Mirrors what the v1 hand-written textarea did; the editor
// now emits this exact format via mention-extension's renderText.
const MENTION_TOKEN = /(?:^|\s)@([a-z0-9][a-z0-9_-]*)/i;

function extractMentionedAgentId(content: string, agentMembers: ChannelMember[]): string | undefined {
  const match = content.match(MENTION_TOKEN);
  if (!match) return undefined;
  const slug = match[1].toLowerCase();
  const agent = agentMembers.find((m) => m.type === "agent" && m.slug?.toLowerCase() === slug);
  return agent?.id;
}

export function MessageInput() {
  const { t } = useTranslation("chat");
  const { conversation, conversationId, sendMessage, isStreaming, abort, hitlToolPart, hitlMessageId, addToolOutput } =
    useChatContext();
  const isChannel = conversation?.type === "channel";
  const { data: members = [] } = useChannelMembers(isChannel ? conversationId : "");

  // Summon seed: consume the one-shot compose text stashed for THIS conversation
  // (set by useSummonExpert / useSummonTeam) and hand it to the composer once.
  const pendingCompose = usePendingComposeStore((s) => s.pending);
  const clearPendingCompose = usePendingComposeStore((s) => s.clearPendingCompose);
  const [seed, setSeed] = useState<{ text: string; mention?: { id: string; label: string; avatar?: string | null } }>();
  useEffect(() => {
    if (pendingCompose && pendingCompose.conversationId === conversationId) {
      setSeed({ text: pendingCompose.text, mention: pendingCompose.mention });
      clearPendingCompose();
    }
  }, [pendingCompose, conversationId, clearPendingCompose]);
  const agentMembers = useMemo(() => members.filter((m): m is ChannelMember => m.type === "agent"), [members]);

  // Mentionables enabled only for channels (direct chats have one agent —
  // routing is implicit, no need for `@picker`).
  const mentionables = useMemo<MentionItem[] | undefined>(() => {
    if (!isChannel) return undefined;
    return agentMembers.map((m) => ({
      id: m.id,
      slug: m.slug ?? "",
      name: m.name ?? "Agent",
      avatar: m.avatar ?? null,
      subtitle: m.description ?? null,
    }));
  }, [isChannel, agentMembers]);

  // HITL replaceInputArea — when the latest assistant turn ends in an
  // `awaitsUser` tool with `inputControl`, render that form in place of the
  // editor. Chat's addToolOutput needs messageId curried in.
  const replaceInputArea = useMemo(() => {
    if (!hitlToolPart || !hitlMessageId) return undefined;
    const toolName = extractToolName(hitlToolPart.type);
    const InputControl = clientToolConfigs[toolName]?.inputControl;
    if (!InputControl) return undefined;
    return (
      <ToolViewProvider displayMode="hitl">
        <InputControl
          part={hitlToolPart}
          addToolOutput={async ({ toolCallId, output }) => {
            addToolOutput(hitlMessageId, toolCallId, output);
          }}
        />
      </ToolViewProvider>
    );
  }, [hitlToolPart, hitlMessageId, addToolOutput]);

  // hitlActive only when textarea still rendered (tools without inputControl
  // — confirm / draft_schedule — keep editor visible but disabled).
  const hitlActive = !replaceInputArea && !!hitlToolPart;

  // ChatStatus mapping — chat-provider exposes a boolean `isStreaming`; the
  // shared AgentInput speaks AI SDK's enum.
  const status: ChatStatus = isStreaming ? "streaming" : "ready";

  return (
    <div className="px-4">
      {/* Mid-flight injection bar — the channel composer never locks. While an
          agent is running, a send is soft-delivered (next step / next arbitration),
          not dropped. Shown only for channels (direct chats have no team to fold
          the message into). */}
      {isChannel && isStreaming && !hitlActive && (
        <div className="text-muted-foreground bg-muted/40 border-border/50 mb-2 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
          <span className="bg-primary size-1.5 shrink-0 animate-pulse rounded-full" />
          <span className="min-w-0 truncate">{t("channel.injbar.running")}</span>
        </div>
      )}
      <AgentInput
        initialText={seed?.text || undefined}
        initialMention={seed?.mention}
        allowSendWhileStreaming={isChannel}
        onSend={({ text, files }) => {
          const trimmed = text.trim();
          // AgentInput widens files to FileList | unknown[]; PromptInput
          // actually delivers `PromptInputFilePart[]` with path/filename/mediaType.
          type FilePartLike = { path?: string; filename?: string; mediaType?: string; uploadId?: string };
          const rawFiles = Array.isArray(files) ? (files as FilePartLike[]) : [];
          const fileList = rawFiles
            .map((f) => ({ path: f.path ?? "", filename: f.filename, mediaType: f.mediaType, uploadId: f.uploadId }))
            .filter((f) => f.path.length > 0);
          if (!trimmed && fileList.length === 0) return;
          const agentId = isChannel ? extractMentionedAgentId(trimmed, members) : undefined;
          sendMessage(trimmed, agentId, fileList.length > 0 ? fileList : undefined);
        }}
        status={status}
        onStop={abort}
        replaceInputArea={replaceInputArea}
        hitlActive={hitlActive}
        mentionables={mentionables}
        showModelSelector={false}
        showMcp
      />
    </div>
  );
}
