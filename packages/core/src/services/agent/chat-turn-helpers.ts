/**
 * Pure helpers for a chat/coordinator agent turn — shared by every host that runs
 * chat execution (server today, desktop once teams land). No IO, no platform deps.
 */

import { SYSTEM_LEAD_AGENT, TOOL_NAME_COMPLETE, TOOL_NAME_TEAM } from "@aibuddy/common";

/** Compose channel-role capabilities separately from the general assistant loadout. */
export function buildChatToolKeys(params: {
  baseToolKeys: readonly string[];
  agentTools: readonly string[] | null | undefined;
  agentId: string;
  conversationType: string;
  hasTeamRuntime: boolean;
}): string[] {
  const allowed = new Set(params.baseToolKeys);
  const keys = params.agentTools?.length
    ? params.agentTools.filter((key) => allowed.has(key))
    : [...params.baseToolKeys];
  // Team orchestration belongs to the channel Lead, not ordinary chats or @mentions.
  const tools = keys.filter((key) => key !== TOOL_NAME_TEAM);
  if (params.conversationType === "channel" && params.agentId === SYSTEM_LEAD_AGENT.id && params.hasTeamRuntime) {
    tools.push(TOOL_NAME_TEAM);
  }
  return tools;
}

const MEMBER_DELIVERY_PART_TYPE = `tool-${TOOL_NAME_COMPLETE}`;

/**
 * Rewrite a team member's delivery message into an attributed, plain-text history
 * entry for the Coordinator's next turn. A member's stored parts carry only the
 * `complete` tool part (a delivery card for the UI); feeding that raw to the
 * Coordinator would read as a tool call IT never made, and drops the author. We
 * instead project it to `[Delivery from team member X] <summary> + files` so the
 * Coordinator knows WHO produced WHAT and can route a precise follow-up.
 * Storage / UI are untouched — this is a read-side, model-only transform.
 */
export function attributeMemberDelivery(authorName: string, parts: unknown[]): unknown[] {
  const summaries: string[] = [];
  const paths: string[] = [];
  for (const part of parts) {
    if (typeof part !== "object" || part === null) continue;
    const p = part as { type?: unknown; input?: unknown; output?: unknown };
    if (p.type !== MEMBER_DELIVERY_PART_TYPE) continue;
    const input = (p.input ?? {}) as { summary?: unknown; paths?: unknown };
    const output = (p.output ?? {}) as { artifacts?: unknown };
    if (typeof input.summary === "string" && input.summary.trim() !== "") summaries.push(input.summary.trim());
    const artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
    for (const a of artifacts) {
      const path = (a as { path?: unknown })?.path;
      if (typeof path === "string") paths.push(path);
    }
    if (paths.length === 0 && Array.isArray(input.paths)) {
      for (const path of input.paths) if (typeof path === "string") paths.push(path);
    }
  }
  const lines = [`[Delivery from team member ${authorName}]`];
  if (summaries.length > 0) lines.push(summaries.join("\n"));
  if (paths.length > 0) lines.push(`Files delivered:\n${paths.map((p) => `- ${p}`).join("\n")}`);
  if (summaries.length === 0 && paths.length === 0) lines.push("(no delivery content)");
  return [{ type: "text", text: lines.join("\n") }];
}

/** Build the channel-context instruction block ("" for non-channels / empty channels). */
export function buildChannelInstructions(conversation: {
  type: string;
  slug: string | null;
  description: string | null;
  topic: string | null;
}): string {
  if (conversation.type !== "channel") return "";
  if (!conversation.description && !conversation.topic) return "";

  const lines: string[] = [];
  lines.push(`You are participating in channel #${conversation.slug ?? "channel"}.`);
  if (conversation.description) {
    lines.push(`About this channel: ${conversation.description}`);
  }
  if (conversation.topic) {
    lines.push(`Current topic: ${conversation.topic}`);
  }
  lines.push("Adapt your responses to fit this channel's purpose and ongoing topic.");
  return lines.join("\n");
}
