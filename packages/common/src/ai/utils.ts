/**
 * AI utility functions — shared between client and server.
 * Ported from myna's utils.ts.
 */

import { isToolUIPart } from "ai";
import type { UIMessage } from "ai";

import type { AssistantMetadata, DataPartEventType, ModelTier } from "../types/ai";
import { STOP_TOOL_NAMES, type ToolName } from "./constants";

// ============================================================================
// Data part utilities
// ============================================================================

/**
 * Extract the real DataPartEvent type from a stream data part.
 * Vercel AI SDK's useChat prefixes custom events with "data-".
 * This function safely strips that prefix to return the standard DataPartEventType.
 */
export function extractDataPartEvent(part: { type: string }): DataPartEventType | string {
  return part.type.replace(/^data-/, "") as DataPartEventType;
}

// ============================================================================
// Tier utilities
// ============================================================================

const TIER_ORDER: Record<string, number> = { lite: 0, pro: 1, ultra: 2 };

/**
 * Check if a user's tier meets the required tier threshold.
 */
export function isTierAccessible(userTier: ModelTier, requiredTier: string): boolean {
  return (TIER_ORDER[userTier] ?? 0) >= (TIER_ORDER[requiredTier] ?? 0);
}

// ============================================================================
// Message utilities
// ============================================================================

/** finishReason values that indicate the stream ended abnormally — never auto-send. */
const TERMINAL_FINISH_REASONS = new Set(["error", "abort", "length"]);

/**
 * Determine if messages should trigger an automatic send.
 *
 * Rules:
 * 1. Last message is user → auto-send (trigger AI response)
 * 2. Last message is assistant with terminal finishReason (error/abort/length) → never auto-send
 * 3. Last message is assistant with pending tool invocations → auto-send
 * 4. Otherwise, don't auto-send
 */
export function shouldSendAutomatically(messages: UIMessage[]): boolean {
  if (messages.length === 0) return false;

  const lastMessage = messages[messages.length - 1];

  // User message → always auto-send
  if (lastMessage.role === "user") {
    return true;
  }

  // Terminal stream state → never auto-send (prevents retry loops on error, respects user abort)
  const metadata = lastMessage.metadata as AssistantMetadata | undefined;
  if (metadata) {
    if (metadata.aborted) return false;
    if (metadata.finishReason && TERMINAL_FINISH_REASONS.has(metadata.finishReason)) return false;
  }

  // Assistant message → check for pending tool invocations
  const lastStepStartIndex = lastMessage.parts.reduce(
    (lastIndex, part, index) => (part.type === "step-start" ? index : lastIndex),
    -1,
  );

  const lastStepToolInvocations = lastMessage.parts
    .slice(lastStepStartIndex + 1)
    .filter(isToolUIPart)
    .filter((part) => !part.providerExecuted);

  if (lastStepToolInvocations.length === 0) {
    return false;
  }

  // Don't auto-send for stop tools (e.g., complete)
  if (STOP_TOOL_NAMES.length) {
    const lastToolInvocation = lastStepToolInvocations[lastStepToolInvocations.length - 1];
    const lastToolName = getToolName(lastToolInvocation);
    if (lastToolName && STOP_TOOL_NAMES.includes(lastToolName as ToolName)) {
      return false;
    }
  }

  return areToolInvocationsComplete(lastStepToolInvocations) || areToolApprovalsComplete(lastStepToolInvocations);
}

/**
 * Extract the tool name from a tool UI part type string.
 *
 * part.type 格式：
 * - "tool-{toolName}" - 标准工具
 * - "dynamic-tool-{toolName}" - 动态工具
 *
 * @example
 * extractToolName("tool-confirm") // "confirm"
 * extractToolName("dynamic-tool-tavily_search") // "tavily_search"
 */
export function extractToolName(type: string): string {
  return type.replace(/^(tool-|dynamic-tool-)/, "");
}

function getToolName(part: unknown): string | undefined {
  const p = part as { type?: string };
  return p?.type ? extractToolName(p.type) : undefined;
}

function areToolInvocationsComplete(parts: unknown[]): boolean {
  return parts.every((part) => {
    const p = part as { state?: string };
    // output-error 不视为 complete — 避免工具输出 JSON 非法等场景触发自动重发死循环
    return p.state === "output-available";
  });
}

function areToolApprovalsComplete(parts: unknown[]): boolean {
  return parts.every((part) => {
    const p = part as { state?: string; approval?: { result?: string } };
    // output-error 同样阻断，与 areToolInvocationsComplete 保持一致
    if (p.state === "output-error") return false;
    if (p.state !== "input-available") return true;
    return p.approval?.result != null;
  });
}

/**
 * Extract text content for title generation from message parts.
 */
export function extractContentForTitle(parts: unknown[]): string {
  const texts: string[] = [];
  for (const part of parts) {
    const p = part as { type: string; text?: string; filename?: string };
    if (p.type === "text" && p.text) {
      texts.push(p.text);
    } else if (p.type === "file" && p.filename) {
      texts.push(`[File: ${p.filename}]`);
    }
  }
  return texts.join("\n").slice(0, 2000);
}
