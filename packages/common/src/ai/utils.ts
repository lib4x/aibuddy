/**
 * AI utility functions — shared between client and server.
 * Ported from myna's utils.ts.
 */

import { isToolUIPart } from "ai";
import type { UIMessage } from "ai";

import type { AppMessagePart, AssistantMetadata, DataPartEventType, UserTier } from "../types/ai";
import { getToolTurnPolicy } from "./constants";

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

const TIER_ORDER: Record<string, number> = { free: 0, lite: 1, pro: 2, ultra: 3 };

/**
 * Check if a user's tier meets the required tier threshold.
 *
 * NOTE: tier does not gate capability in this product (capability is universal). This helper
 * remains only as an escape hatch for a rare, explicitly-floored resource. Platform models /
 * skills default to `minTier: "free"`, so this returns true for every tier in the normal path.
 */
export function isTierAccessible(userTier: UserTier, requiredTier: string): boolean {
  return (TIER_ORDER[userTier] ?? 0) >= (TIER_ORDER[requiredTier] ?? 0);
}

// ============================================================================
// Message utilities
// ============================================================================

/**
 * Namespace key for aibuddy-private markers carried on a UI message part via the AI-SDK
 * `providerMetadata` channel. This channel round-trips through persistence (it's plain JSON on
 * the part) and — critically — `convertToModelMessages` still sends the part's text to the model.
 */
export const AIBUDDY_PART_META = "aibuddy";

/**
 * Build a text part the MODEL must see but the UI must NOT render. Used for context the agent
 * needs up front without showing it as user speech — e.g. the job-coach kickoff carries the
 * candidate / job / company snapshot this way while the user only sees "开始求职辅导".
 *
 * The text still reaches the model (it's an ordinary text part); the UI drops it via
 * {@link isHiddenPart}. Mark, don't strip — so a later turn / reload / model pass keeps the context.
 */
export function hiddenTextPart(text: string): Extract<AppMessagePart, { type: "text" }> {
  return { type: "text", text, providerMetadata: { [AIBUDDY_PART_META]: { hidden: true } } };
}

/** True for a part flagged model-only via {@link hiddenTextPart} — the UI must skip it. */
export function isHiddenPart(part: AppMessagePart): boolean {
  const meta = (part as { providerMetadata?: Record<string, Record<string, unknown>> }).providerMetadata;
  return meta?.[AIBUDDY_PART_META]?.hidden === true;
}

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

  // A backend-ended turn must never be restarted by the client. The precise runtime
  // condition was already evaluated server-side; here the shared policy is authoritative.
  const hasTurnEndingTool = lastStepToolInvocations.some((part) => {
    const toolName = getToolName(part);
    return toolName !== undefined && getToolTurnPolicy(toolName) !== undefined;
  });
  if (hasTurnEndingTool) {
    return false;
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

/**
 * Terminal `errorText` stamped on a tool part that never completed (user Stop / stream
 * interrupt). Shared by the backend's finalize-time terminalization and the client's
 * live-view reconcile, so the streamed view and the after-refresh DB view render the
 * same string — no drift between the two sites.
 */
export const INTERRUPTED_TOOL_ERROR_TEXT = "Cancelled";

/**
 * 收尾在途工具调用 —— abort 时流被 `controller.close()`,在途工具的终态 output part
 * 来不及 flush,part 停在 `input-available` / `input-streaming`。前端 `getToolStatus`
 * 把这两个 state 判为 `isPending` → 卡片永久 shimmer(实时 + 重开都是)。
 *
 * 这里把这类"孤儿"工具 part 收尾成终态 `output-error`,给它一个确定结局,shimmer 消失。
 * 只碰这两个执行中 state:
 *   - `approval-requested` / `approval-responded`(HITL 等待用户)是合法待定态 —— 不动
 *   - `output-*`(已终态)—— 不动
 *
 * **只应在 abort / error 收尾时调用,不要在正常完成路径调** —— 正常结束时一个待批的 HITL
 * 工具本就停在合法待定态,正常完成不该把它判成错误。
 *
 * 纯函数,返回新数组;元素类型透传,便于调用方保持 parts 的静态类型。
 */
export function terminatePendingToolParts<P>(parts: readonly P[], errorText: string): P[] {
  return parts.map((part) => {
    const p = part as { type?: string; state?: string; output?: unknown };
    const isToolPart = typeof p.type === "string" && (p.type.startsWith("tool-") || p.type === "dynamic-tool");
    if (!isToolPart || (p.state !== "input-available" && p.state !== "input-streaming")) {
      return part;
    }
    const { output: _output, ...rest } = p;
    return { ...rest, state: "output-error", errorText } as P;
  });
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
