/**
 * Glue layer between the message stream and the skill subsystem.
 *
 * The skill module (`agent/skill/`) deliberately knows nothing about
 * `UIMessage` / `ZapvolMessagePart` — it just resolves skill names into
 * `<task_reminder>` content blocks. This file is the one place where the
 * two domains meet: it parses the user's first message text, hands names
 * to the resolver, and patches the resulting reminders back into that
 * message's text part.
 *
 * Idempotency:
 *   The DB stores the user's RAW input (with `/skill-name` tokens). Each
 *   round reparses that raw text and re-resolves to the same byte-identical
 *   prepended reminder blocks, so prompt-cache survives across rounds.
 *
 * One-shot per task:
 *   `context.userSkillsInjected` (set by this function) prevents the
 *   resolver — and its side effects (deps install, audit emission) — from
 *   re-running every round. The TEXT transformation still runs every round
 *   to keep the message shape stable; only the resolver IO is gated.
 */

import { parseSkillActivation, type ZapvolMessage, type ZapvolMessagePart } from "@zapvol/common";

import type { Logger } from "../logger";
import { wrapTaskReminder } from "./compaction/utils/format";
import type { ZapvolContext } from "./context";
import {
  computeActiveSkills,
  defaultSkillScopes,
  skillRegistry,
  type ComputeActiveSkillsResult,
  type UserActivationFailure,
} from "./skill";

export interface InjectUserSkillsResult {
  messages: ZapvolMessage[];
  failures: UserActivationFailure[];
  /** Skill names that were activated this call. Empty on cache hits. */
  activated: string[];
}

/**
 * Find the first user message and the index of its first text part.
 * Returns null when neither exists — the caller should treat that as "no
 * skill injection possible" and pass through messages unchanged.
 */
function findFirstUserText(messages: ZapvolMessage[]): {
  msgIndex: number;
  partIndex: number;
  text: string;
} | null {
  const msgIndex = messages.findIndex((m) => m.role === "user");
  if (msgIndex < 0) return null;
  const msg = messages[msgIndex];
  const partIndex = msg.parts.findIndex((p) => p.type === "text");
  if (partIndex < 0) return null;
  const part = msg.parts[partIndex] as Extract<ZapvolMessagePart, { type: "text" }>;
  return { msgIndex, partIndex, text: part.text };
}

/**
 * Replace one text part inside an immutable messages array — every layer
 * (parts → message → array) is freshly cloned so AI SDK / persistence
 * references to the originals stay valid.
 */
function replaceTextPart(
  messages: ZapvolMessage[],
  msgIndex: number,
  partIndex: number,
  newText: string,
): ZapvolMessage[] {
  const msg = messages[msgIndex];
  const part = msg.parts[partIndex] as Extract<ZapvolMessagePart, { type: "text" }>;
  const newParts: ZapvolMessagePart[] = [...msg.parts];
  newParts[partIndex] = { ...part, text: newText };
  const newMsg: ZapvolMessage = { ...msg, parts: newParts };
  const newMessages = [...messages];
  newMessages[msgIndex] = newMsg;
  return newMessages;
}

/**
 * Compose the final replacement text — reminders (one per resolved skill) +
 * an optional failure summary block + the user's clean task prose.
 */
function buildInjectedText(
  reminders: readonly string[],
  failures: readonly UserActivationFailure[],
  cleanText: string,
): string {
  const failureBlock =
    failures.length > 0
      ? wrapTaskReminder(
          [
            "[Skill activation failures — user requested skills that could not be activated]",
            ...failures.map((f) => `- ${f.skillName}: ${f.reason}`),
          ].join("\n"),
        )
      : null;

  const blocks = [...reminders, ...(failureBlock ? [failureBlock] : [])];
  if (blocks.length === 0) return cleanText;
  return cleanText.length > 0 ? `${blocks.join("\n\n")}\n\n${cleanText}` : blocks.join("\n\n");
}

/**
 * Apply user-explicit skill activations to a `messages` array.
 *
 * Round 1: parses the first user message, computes skill activations (loads
 * files, emits audit, installs deps), patches the message text with reminder
 * blocks. `context.userSkillsInjected` flips to true.
 *
 * Round 2+: the cached activations (`context.userSkillsCache`) are reused —
 * the same reminder strings are stitched into the same message position
 * without re-running `computeActiveSkills`. Same input → same output (byte
 * identical), so the prompt cache hits.
 */
export async function injectUserSkills(params: {
  messages: ZapvolMessage[];
  context: ZapvolContext;
  log: Logger;
}): Promise<InjectUserSkillsResult> {
  const { messages, context, log } = params;

  const found = findFirstUserText(messages);
  if (!found) return { messages, failures: [], activated: [] };

  // Registry-aware parse: unknown slash tokens (e.g. typos like `/xyz`) flow
  // through as user content and never reach `computeActiveSkills` — no
  // spurious `skill_not_found` failure block surfaces to the model.
  // Activation-time failures (kill switch, gate filter, file IO) are unaffected.
  //
  // Skill availability is independent of the sandbox — content flows through
  // SkillStorage (R2 / FS). Scope list is derived from userId via
  // defaultSkillScopes (system + user).
  const knownSkills = new Set(
    (
      await skillRegistry.listMetasAcross(defaultSkillScopes(context.userId), {
        excludeGloballyDisabled: true,
      })
    ).map((s) => s.name),
  );

  const { skills, cleanText } = parseSkillActivation(found.text, { knownSkills });
  if (skills.length === 0) return { messages, failures: [], activated: [] };

  // Cache key encodes the inputs to resolution: skill name list + kill-switch
  // state. If either changes mid-task (admin removes a skill, user toggles
  // kill switch), the cached reminder strings would be inconsistent with
  // current state — invalidate and re-resolve to keep the prompt truthful.
  const cacheKey = `${skills.join(",")}|kill=${Boolean(context.skillKillSwitch)}`;

  let activations: ComputeActiveSkillsResult;
  const cached = context.userSkillsCache as (ComputeActiveSkillsResult & { __cacheKey?: string }) | undefined;
  if (cached && cached.__cacheKey === cacheKey) {
    activations = cached;
  } else {
    activations = await computeActiveSkills({ skills, context, log });
    // Stash the key on the cached object — single-property carrier, kept
    // private via the leading `__`. Type-erased slot on context tolerates it.
    Object.assign(activations, { __cacheKey: cacheKey });
    context.userSkillsCache = activations;
  }

  const { reminders, failures } = activations;
  if (reminders.length === 0 && failures.length === 0) {
    return { messages, failures: [], activated: [] };
  }

  const newText = buildInjectedText(reminders, failures, cleanText);
  const newMessages = replaceTextPart(messages, found.msgIndex, found.partIndex, newText);

  return {
    messages: newMessages,
    failures,
    activated: skills.filter((name) => !failures.some((f) => f.skillName === name)),
  };
}
