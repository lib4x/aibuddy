import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { isTextUIPart, isToolUIPart, type ChatAddToolOutputFunction } from "ai";
import { View } from "lucide-react";
import { useTranslation } from "react-i18next";

import { extractToolName, findSystemAgent } from "@aibuddy/common";
import type { AppMessage, AppMessagePart, AppToolPart, AppUIMessage, ChatMessageItem } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { MessageBody } from "@/components/message/message-body";
import { MessagePart } from "@/components/message/message-part";
import { MessageStatusBlock } from "@/components/message/message-status-block";
import { RelativeTime } from "@/components/relative-time";
import { StepMeter } from "@/components/step-meter";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useTeamSnapshot } from "@/hooks/queries/use-team";
import {
  computeProcessStats,
  findStageChainEnd,
  findStageChainStart,
  useAgentMessage,
} from "@/hooks/use-agent-message";
import { useSession } from "@/hooks/use-auth";
import { resolveMemberFromSnapshot } from "@/hooks/use-team-hydration";
import { useAllTeams, useTeamActions } from "@/stores/team-store";
import { useToolActions } from "@/stores/tool-store";

import { useChatContext } from "../chat-context";
import { BriefBand } from "./brief-band";
import { hasMention, MentionText } from "./mention-text";

export interface MessageRowProps {
  message: ChatMessageItem;
  isFirst: boolean;
  isLast: boolean;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// A member's "process" = its tool calls other than `complete` (the deliverable).
// Used only for the "view process" step count + the live latest-step peek.
function isProcessTool(p: AppMessagePart): boolean {
  return isToolUIPart(p) && extractToolName((p as AppToolPart).type) !== "complete";
}

// Compact token count for the process line's effort tail (12400 → "12.4K") — same
// vocabulary as the panel roster's token metric, so effort reads one way across surfaces.
const TOKEN_FORMAT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

// A team member's timeline body is JUST its delivery: the `complete` part. A worker
// delivers via complete({ summary, paths }) — everything else it emits (tool calls,
// model reasoning, narration text) is "process", collapsed into the "view process"
// affordance + the panel's full stream, never rendered raw in the channel. Positive
// filter on purpose: the old negative filter (exclude process tools) leaked every
// non-tool part — reasoning AND narration text — into the body. (Non-member agents
// render everything; this gate is member-only.)
function isMemberDelivery(p: AppMessagePart): boolean {
  return isToolUIPart(p) && extractToolName((p as AppToolPart).type) === "complete";
}

// Stable empty-parts ref so useMemo deps don't churn when a member has no trace yet.
const EMPTY_PARTS: AppMessagePart[] = [];

/**
 * ChatGPT-style hybrid row:
 *   - Self (user):   right-aligned soft bubble (`bg-primary/8`, max-w-[75%]),
 *                    avatar on the right — visual anchor for "this is me"
 *                    without going full WhatsApp-bubble heaviness
 *   - Agent (other): left avatar + name/time header, no bubble, content fills
 *                    the column up to a phantom right slot that mirrors the
 *                    user avatar column — both senders' content stops at the
 *                    same right-side column line
 *
 * The asymmetry matches reality: agent output is long-form (markdown / code /
 * tool results — needs width); user messages are typically short prompts
 * (need identity, not width). Mainstream agent products (ChatGPT, Claude,
 * Cursor) all use this layout.
 */
function MessageRowComponent({ message, isFirst, isLast }: MessageRowProps) {
  const isAgent = message.senderType === "agent";
  const isSelf = !isAgent;
  const isStreaming = message.status === "streaming";
  const { t } = useTranslation("chat");
  const { agentMembers, addToolOutput: chatAddToolOutput } = useChatContext();
  const { data: user } = useSession();
  // Team members stream into the timeline under their own id (not a channel
  // agent — the id is a team_member id). Resolve their display identity + host
  // team from the live team-store; avatar is keyed by the member's agentType
  // (= agent slug) via the app-wide agent list so each reads as a distinct persona.
  // ALL teams (not just active): a finished team's members still authored their
  // past messages — gating identity resolution on `active` made completed workers
  // render as the generic "Agent".
  const teams = useAllTeams();
  const { data: allAgents } = useAgentList();
  const { selectMember } = useTeamActions();
  const { setActiveToolCallId } = useToolActions();
  // Live path — resolve the member from the team store (populated by WS while running, or by a
  // prior hydration). memberParts = this member's full execution trace; the timeline "process"
  // (step count + latest step) reads from HERE, not the chat message (which carries only delivery).
  const liveCtx = useMemo(() => {
    if (!isAgent || !message.senderId) return null;
    for (const team of teams) {
      const m = team.members.find((mm) => mm.id === message.senderId);
      if (m)
        return {
          member: m,
          teamId: team.teamId,
          spawnToolCallId: team.spawnToolCallId,
          memberParts: (team.memberParts[m.id] ?? []) as AppMessagePart[],
          // The member's task — prefer the one it's actively working, else any. Feeds the
          // BriefBand (title + full prompt) rendered above this member's delivery.
          task:
            team.tasks.find((tt) => tt.assignedTo === m.id && tt.status === "in_progress") ??
            team.tasks.find((tt) => tt.assignedTo === m.id),
        };
    }
    return null;
  }, [teams, isAgent, message.senderId]);

  // Cold-open path — a member row self-resolves from its own team snapshot (keyed by the message's
  // `teamId`), so identity + shortcut render WITHOUT waiting on anyone to hydrate the store. Only
  // fetches when the live store can't resolve it (settled/historical teams), and the message
  // carries a teamId. React Query dedups the fetch across all rows of the same team.
  const needSnapshot = isAgent && Boolean(message.senderId) && Boolean(message.teamId) && !liveCtx;
  const { data: snapshot } = useTeamSnapshot(message.teamId ?? undefined, needSnapshot);
  const teamCtx = useMemo(() => {
    if (liveCtx) return liveCtx;
    if (!snapshot || !message.senderId || !message.teamId) return null;
    const resolved = resolveMemberFromSnapshot(snapshot, message.senderId);
    if (!resolved) return null;
    return {
      member: resolved.member,
      teamId: message.teamId,
      // No team_create toolCallId on the cold path — the store apply (via useTeamSnapshot) still
      // makes the workspace panel resolvable; the spawn-tool pin is a best-effort extra.
      spawnToolCallId: undefined as string | undefined,
      memberParts: resolved.memberParts as AppMessagePart[],
      task: resolved.task,
    };
  }, [liveCtx, snapshot, message.senderId, message.teamId]);
  const teamMember = teamCtx?.member ?? null;
  const memberTrace = teamCtx?.memberParts ?? EMPTY_PARTS;
  const teamMemberAvatar = useMemo(
    () => (teamMember ? (allAgents?.find((a) => a.slug === teamMember.agentType)?.avatar ?? null) : null),
    [allAgents, teamMember],
  );
  // Open this member's full stream in the workspace panel (execution detail
  // lives there, not in the timeline).
  const openMemberStream = useCallback(() => {
    if (!teamCtx) return;
    selectMember(teamCtx.teamId, teamCtx.member.id);
    if (teamCtx.spawnToolCallId) setActiveToolCallId(teamCtx.spawnToolCallId);
  }, [teamCtx, selectMember, setActiveToolCallId]);

  // Adapter: tool components call AI SDK's `({ tool, toolCallId, output })`
  // signature, but our chat hook signature is `(messageId, toolCallId, output)`
  // so we curry messageId from the row's message.
  const addToolOutput = useCallback<ChatAddToolOutputFunction<AppUIMessage>>(
    ({ toolCallId, output }) => {
      chatAddToolOutput(message.id, toolCallId, output);
    },
    [chatAddToolOutput, message.id],
  );

  // Resolve sender identity. The built-in lead (aibuddy) / nudge are code-defined
  // system agents, not DB members — resolve them by id so their name + logo render
  // even though they never appear in `agentMembers`.
  const systemSender = isAgent ? findSystemAgent(message.senderId) : undefined;
  const senderMember = isAgent ? agentMembers.find((a) => a.id === message.senderId) : undefined;
  const senderName = isAgent
    ? (senderMember?.name ?? systemSender?.name ?? teamMember?.name ?? "Agent")
    : (user?.name ?? "You");
  const senderAvatar = isAgent
    ? (senderMember?.avatar ?? systemSender?.avatar ?? teamMemberAvatar)
    : (user?.avatar ?? null);
  const senderExpert = isAgent
    ? allAgents?.find((a) => a.id === message.senderId || a.slug === teamMember?.agentType)
    : undefined;

  // Agent message hooks (write_todos merge + stage chain bridge).
  // Always called for hook-order consistency; user messages just pass through.
  const aibuddyMessage = useMemo<AppMessage>(
    () =>
      ({
        id: message.id,
        role: isAgent ? "assistant" : "user",
        parts: (message.parts ?? []) as AppMessagePart[],
        metadata: message.metadata ?? undefined,
      }) as AppMessage,
    [message.id, message.parts, message.metadata, isAgent],
  );
  // Pass isStreaming so the hook applies the correct write_todos merge mode
  // (matches AgentMessage in task pipeline — see components/message/agent-message.tsx).
  const mergedParts = useAgentMessage(aibuddyMessage, isStreaming);
  const parts = isAgent ? mergedParts : ((message.parts ?? []) as AppMessagePart[]);
  // Team members: the timeline shows the DELIVERY, not the working. Body = the
  // `complete` deliverable only; tool calls, reasoning, and narration text all fold
  // into "process" (collapsed affordance + panel). Non-members render everything.
  const bodyParts = useMemo(() => (teamMember ? parts.filter(isMemberDelivery) : parts), [teamMember, parts]);
  // Process steps come from the member's full execution trace in the team store, NOT
  // the chat message (which carries only the delivery). One cell per process tool call;
  // an `output-error` tool marks its cell red — same StepMeter language as the DAG card.
  const processSteps = useMemo(() => {
    if (!teamMember) return { count: 0, errorIdx: [] as number[] };
    const procs = memberTrace.filter(isProcessTool);
    const errorIdx = procs.reduce<number[]>((acc, p, i) => {
      if ((p as { state?: string }).state === "output-error") acc.push(i);
      return acc;
    }, []);
    return { count: procs.length, errorIdx };
  }, [teamMember, memberTrace]);
  // A team member's deliverable IS its `complete` call, and the member stream does
  // NOT stop on complete (it keeps stepping / idle-exits later — only the step
  // budget or the LLM ending its turn stops it). So message.status can stay
  // "streaming" long after the work is delivered. Treat the member as done for
  // DISPLAY the moment `complete` is present — otherwise the row shows the finished
  // deliverable AND a "working" spinner + live step at the same time ("stuck
  // loading though it's done"). Non-member agents are unaffected (no complete →
  // showStreaming === isStreaming).
  const memberDelivered = useMemo(() => Boolean(teamMember) && parts.some(isMemberDelivery), [teamMember, parts]);
  const showStreaming = isStreaming && !memberDelivered;
  // While a member is actively streaming (not yet delivered), surface its LATEST
  // process step live so the timeline conveys real progress. Only the tail step —
  // earlier steps recede into the panel's full trace.
  const latestProcessPart = useMemo(() => {
    if (!teamMember || !showStreaming) return null;
    for (let i = memberTrace.length - 1; i >= 0; i--) if (isProcessTool(memberTrace[i])) return memberTrace[i];
    return null;
  }, [teamMember, showStreaming, memberTrace]);
  // Team member with upstream deps → a one-line "picks up from X" handoff beat above
  // its message. The DAG baton-pass (upstream delivers → this member auto-unlocks) is
  // otherwise invisible in the stream — an implicit gap between two agents' messages.
  // Surfacing it makes the collaboration read as choreography, not parallel monologues.
  // dependsOn IS a list of member names, so it renders directly.
  const handoffNames = useMemo(() => {
    const deps = teamMember?.dependsOn ?? [];
    if (deps.length === 0) return null;
    return deps.length <= 2 ? deps.join(", ") : `${deps.slice(0, 2).join(", ")} +${deps.length - 2}`;
  }, [teamMember]);
  // User-side never enters a write_todos chain — gate the computation so user
  // text never gets ChainBridge-wrapped.
  const chainStart = useMemo(() => (isAgent ? findStageChainStart(bodyParts) : -1), [bodyParts, isAgent]);
  // Chain conclusion: when the LAST write_todos has all todos done, close
  // out the chain so post-completion narrative renders standalone instead
  // of nested under the visual chain (avoids the bug where complete + closing
  // text get indented as if subparts of the final write_todos card).
  // terminal（流已终止）也收口：末阶段即便仍 in_progress，交付文本已被 useAgentMessage 抬到
  // 顶层，收口让它以干净顶层答案渲染。terminal 判定须与 useAgentMessage 内保持一致。
  const terminal =
    (message.metadata as { finishReason?: string } | undefined)?.finishReason !== undefined || !isStreaming;
  const chainEnd = useMemo(
    () => (isAgent ? findStageChainEnd(bodyParts, terminal) : -1),
    [bodyParts, isAgent, terminal],
  );

  // Process fold — same collapse as the task pipeline (see components/message/agent-message.tsx).
  // Only non-member agent turns fold: a team member's body is already just its `complete` delivery
  // (its process lives in `processRegion` + the panel), so `findDeliveryStart` finds nothing to fold.
  // `wasStreamingRef` separates "just finished live" (open → auto-collapse) from history (mount closed).
  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (isStreaming) wasStreamingRef.current = true;
  }, [isStreaming]);
  const processStats = useMemo(() => {
    if (!isAgent || teamMember) return undefined;
    const stats = computeProcessStats((message.parts ?? []) as AppMessagePart[]);
    const meta = message.metadata as { completedAt?: number; createdAt?: number } | null | undefined;
    const durationMs =
      typeof meta?.completedAt === "number" && typeof meta?.createdAt === "number"
        ? meta.completedAt - meta.createdAt
        : undefined;
    return { ...stats, durationMs };
  }, [isAgent, teamMember, message.parts, message.metadata]);
  const autoCollapse = wasStreamingRef.current && terminal;

  const isError = message.status === "error";
  const isCancelled = message.status === "cancelled";

  // Custom renderer: substitute MentionText for text parts containing @mentions.
  // Falls back to default MessagePart for everything else.
  const renderPart = useCallback(
    (part: AppMessagePart) => (isTextUIPart(part) && hasMention(part.text) ? <MentionText text={part.text} /> : null),
    [],
  );

  // Process region (team members only). Streaming: a one-line entry into the
  // full stream PLUS a live view of the member's latest step, so the timeline
  // conveys real progress. Done: collapses to just the entry — the full trace
  // lives in the workspace panel.
  // Effort tail for the process line — tokens spent + a worded error count. The step
  // meter already carries "how many steps + which failed" visually; these add the
  // complementary signals (effort, and a readable caveat for the red cells) so the line
  // isn't just "icon + label + a few cells" adrift in whitespace, and it reads with the
  // same steps·errors·tokens vocabulary as the panel roster.
  const memberTokens = teamMember?.totalTokens ?? 0;
  const processErrorCount = processSteps.errorIdx.length;
  const processRegion =
    teamMember && processSteps.count > 0 ? (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={openMemberStream}
          className="text-muted-foreground hover:text-foreground hover:bg-accent -ml-1.5 flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm transition-colors"
        >
          <View className="size-3.5 shrink-0" />
          <span>{showStreaming ? t("channel.member.working") : t("channel.member.viewProcess")}</span>
          {/* Steps as cells (not a raw number) — same StepMeter vocabulary as the DAG card,
              so one metric reads one way across surfaces. Active (streaming) cells are the
              stronger ink; errored steps are red. Exact count is in the meter's title. */}
          <StepMeter steps={processSteps.count} errorIdx={processSteps.errorIdx} active={showStreaming} />
          {/* Effort + caveat tail — muted so the deliverable stays the hero. */}
          {memberTokens > 0 && (
            <span className="text-muted-foreground/70">
              <span className="text-muted-foreground/40 mx-1">·</span>
              {t("channel.member.tokens", { value: TOKEN_FORMAT.format(memberTokens) })}
            </span>
          )}
          {processErrorCount > 0 && (
            <span className="text-muted-foreground/70">
              <span className="text-muted-foreground/40 mx-1">·</span>
              {t("channel.member.errorCount", { count: processErrorCount })}
            </span>
          )}
        </button>
        {latestProcessPart && (
          // Live current step — muted + indented behind a hairline rail so it
          // reads as an ephemeral trace above the deliverable, not final content.
          <div className="border-border/50 text-muted-foreground ml-1 border-l pl-2.5">
            <MessagePart part={latestProcessPart} isStreaming addToolOutput={addToolOutput} />
          </div>
        )}
      </div>
    ) : null;

  const hasBody = bodyParts.length > 0;
  const renderedBody =
    hasBody || processRegion ? (
      <div className="flex flex-col gap-1.5 text-sm">
        {/* Team member: process on top → a hairline → the deliverable / narration
            below. Process 在前、交付在后, so the run reads as "here's the trace,
            here's what I delivered" (matches the approved design baseline).
            processRegion is null for non-members, so this only shapes member turns. */}
        {processRegion}
        {processRegion && hasBody && <div className="border-border/40 border-t" />}
        {hasBody && (
          <MessageBody
            parts={bodyParts}
            chainStart={chainStart}
            chainEnd={chainEnd}
            role={isAgent ? "assistant" : "user"}
            isStreaming={isStreaming}
            addToolOutput={addToolOutput}
            renderPart={renderPart}
            terminal={terminal}
            autoCollapse={autoCollapse}
            processStats={processStats}
          />
        )}
        {isError && <MessageStatusBlock variant="error" />}
        {isCancelled && <MessageStatusBlock variant="cancelled" />}
      </div>
    ) : showStreaming ? (
      <div className="flex items-center gap-1.5 py-1">
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:0ms]" />
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:150ms]" />
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:300ms]" />
      </div>
    ) : isError ? (
      <MessageStatusBlock variant="error" />
    ) : isCancelled ? (
      <MessageStatusBlock variant="cancelled" />
    ) : null;

  // ─── Self (user) — right-aligned soft bubble + avatar mirror ────────────
  if (isSelf) {
    return (
      <div className={cn("group flex justify-end gap-3 px-4 py-0.5", isFirst && "mt-4", isLast && "mb-1")}>
        <div className="flex max-w-[75%] min-w-0 flex-col items-end">
          {isFirst && (
            <div className="mb-0.5 flex items-baseline gap-2">
              <RelativeTime iso={message.createdAt} className="text-muted-foreground text-xs" />
              <span className="text-foreground text-sm font-semibold">{senderName}</span>
            </div>
          )}
          <div className="bg-primary/8 text-foreground rounded-2xl rounded-tr-sm px-3.5 py-2">{renderedBody}</div>
        </div>
        <div className="w-9 shrink-0 pt-0.5">
          {isFirst ? (
            // Shape distinguishes human from agent at a glance — people are circular,
            // agents stay square (the all-site default). Faster to read than the
            // left/right column split. Scoped to the channel timeline only.
            <AgentAvatar size="default" shape="circle" name={senderName} avatar={senderAvatar} />
          ) : (
            <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 text-2xs block text-left tabular-nums transition-colors">
              {formatTime(message.createdAt)}
            </span>
          )}
        </div>
      </div>
    );
  }

  // An agent turn with nothing to render — no deliverable, no live process, not
  // streaming/error/cancelled — is an empty shell (e.g. a team member woken by a
  // downstream event that idle-exited without producing output). Skip it entirely
  // rather than stamping an empty avatar + name row into the channel; a stack of
  // those is exactly the "feels long / noisy" problem for a many-member team.
  if (isAgent && renderedBody === null) return null;

  // ─── Agent (other) — left avatar, right phantom slot mirrors user avatar
  //     column so agent content's right boundary lines up with where user
  //     avatars sit. Without the phantom, agent text extends ~48px past that
  //     column line and the two-column visual frame breaks. ────────────────
  return (
    <div className={cn("group flex gap-3 px-4 py-0.5", isFirst && "mt-4", isLast && "mb-1")}>
      <div className="w-9 shrink-0 pt-0.5">
        {isFirst ? (
          <AgentAvatar size="default" name={senderName} avatar={senderAvatar} agent={senderExpert} />
        ) : (
          <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 text-2xs block text-right tabular-nums transition-colors">
            {formatTime(message.createdAt)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {isFirst && (
          <div className="mb-0.5 flex items-baseline gap-2">
            <span className="text-foreground text-sm font-semibold">{senderName}</span>
            <RelativeTime iso={message.createdAt} className="text-muted-foreground text-xs" />
          </div>
        )}
        {/* Brief band — a worker's first line: what it was told to do. Handoff (接自 X)
            folds into the band's tail rather than owning its own row, so the structural
            markup stays light above the delivery. */}
        {teamMember && <BriefBand member={teamMember} task={teamCtx?.task} handoffFrom={handoffNames} />}
        {renderedBody}
      </div>

      <div aria-hidden className="w-9 shrink-0" />
    </div>
  );
}

/**
 * Memoize on message ref + isFirst/isLast booleans. During streaming the
 * `messages` array gets a new ref each chunk, but only the streaming message
 * object's ref changes — non-streaming history rows skip re-render entirely
 * when context updates ripple through MessageList.
 *
 * Note: `useChatContext` inside this component still subscribes to context
 * changes; React re-renders the component when context value changes even with
 * memo. The internal hooks (useAgentMessage, MessagePart memo) ensure the
 * actual rendering work is cached, so the re-render is cheap.
 */
export const MessageRow = memo(MessageRowComponent, (prev, next) => {
  return prev.message === next.message && prev.isFirst === next.isFirst && prev.isLast === next.isLast;
});
