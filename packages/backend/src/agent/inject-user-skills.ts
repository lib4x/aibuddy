/**
 * Glue layer between the message stream and the skill subsystem.
 *
 * The skill module (`agent/skill/`) deliberately knows nothing about
 * `UIMessage` / `AppMessagePart` — it just validates a list of skill names
 * and tells us which passed. This file is the one place where the two domains
 * meet: it parses the user's first message text, hands names to the validator,
 * strips the `/skill-name` tokens out of the visible prose, and patches a
 * **directive reminder** back into that message asking the model to load each
 * skill via `view_skill`.
 *
 * Progressive-load model:
 *   `/skill-name` does NOT cause SKILL.md content to enter the user message.
 *   Instead, a short `<task_reminder>` block tells the model which skills the
 *   user requested. The model then calls `view_skill(skill_name)` to load each
 *   on demand — same path as model-auto activation. Benefits:
 *   - User message stays lean (no 10KB+ content blocks bloating every step's prompt)
 *   - Single skill-load path (trust boundary / audit / LRU loop guard all live in
 *     view-skill.tool.ts, not duplicated here)
 *   - Compaction tiers can shrink view_skill tool results across rounds
 *     (they cannot meaningfully shrink content embedded directly in user message)
 *
 * Idempotency:
 *   The DB stores the user's RAW input (with `/skill-name` tokens). Each turn
 *   reparses that raw text and re-builds the same byte-identical directive +
 *   failure blocks, so prompt-cache survives across rounds.
 */

import { parseSkillActivation, type AppMessage, type AppMessagePart } from "@zapvol/common";

import { getLogger } from "../logger";
import { wrapTaskReminder, type RuntimeContext } from "./context";
import {
  defaultSkillScopes,
  skillRegistry,
  validateUserSkills,
  type UserActivationFailure,
} from "./skill";

const log = getLogger("inject-user-skills");

/**
 * Find the first user message and the index of its first text part.
 * Returns null when neither exists — the caller should treat that as "no
 * skill injection possible" and pass through messages unchanged.
 */
function findFirstUserText(messages: AppMessage[]): {
  msgIndex: number;
  partIndex: number;
  text: string;
} | null {
  const msgIndex = messages.findIndex((m) => m.role === "user");
  if (msgIndex < 0) return null;
  const msg = messages[msgIndex];
  const partIndex = msg.parts.findIndex((p) => p.type === "text");
  if (partIndex < 0) return null;
  const part = msg.parts[partIndex] as Extract<AppMessagePart, { type: "text" }>;
  return { msgIndex, partIndex, text: part.text };
}

/**
 * Replace one text part inside an immutable messages array — every layer
 * (parts → message → array) is freshly cloned so AI SDK / persistence
 * references to the originals stay valid.
 */
function replaceTextPart(
  messages: AppMessage[],
  msgIndex: number,
  partIndex: number,
  newText: string,
): AppMessage[] {
  const msg = messages[msgIndex];
  const part = msg.parts[partIndex] as Extract<AppMessagePart, { type: "text" }>;
  const newParts: AppMessagePart[] = [...msg.parts];
  newParts[partIndex] = { ...part, text: newText };
  const newMsg: AppMessage = { ...msg, parts: newParts };
  const newMessages = [...messages];
  newMessages[msgIndex] = newMsg;
  return newMessages;
}

/**
 * Compose the final replacement text — a single directive reminder naming the
 * validated skills + an optional failure block + the user's clean task prose.
 *
 * Stable byte-identical output across rounds: the directive lists names in the
 * same order they appeared in the user's `/skill-name` tokens; failure block
 * format mirrors the directive's structure.
 */
function buildInjectedText(
  activated: readonly string[],
  failures: readonly UserActivationFailure[],
  cleanText: string,
): string {
  const blocks: string[] = [];

  if (activated.length > 0) {
    blocks.push(
      wrapTaskReminder(
        `[User invoked skills: ${activated.join(", ")}]\n` +
          `Load each via view_skill(skill_name=...) before acting on the user's task. ` +
          `Once each SKILL.md is loaded, follow its instructions precisely.`,
      ),
    );
  }

  if (failures.length > 0) {
    blocks.push(
      wrapTaskReminder(
        [
          "[Skill activation failures — user requested skills that could not be activated]",
          ...failures.map((f) => `- ${f.skillName}: ${f.reason}`),
        ].join("\n"),
      ),
    );
  }

  if (blocks.length === 0) return cleanText;
  return cleanText.length > 0 ? `${blocks.join("\n\n")}\n\n${cleanText}` : blocks.join("\n\n");
}

/**
 * Apply user-explicit skill activations to a `messages` array.
 *
 * Parses the first user message, validates skill names (skills disabled / not found /
 * gate filter), and patches the message text with a directive reminder.
 *
 * Emits a rollup `skill.user_activation_applied` log when activations or failures
 * fire, so callers don't repeat the same conditional log block.
 */
export async function injectUserSkills(params: {
  messages: AppMessage[];
  context: RuntimeContext;
  /** Effective tool keys — gate `/skill` activations by allowed tools (consistent with view_skill). */
  toolKeys: readonly string[];
}): Promise<AppMessage[]> {
  const { messages, context } = params;

  const found = findFirstUserText(messages);
  if (!found) return messages;

  // Fast path: no `/` in text → no possible skill activation, skip registry IO.
  // Saves one async listMetasAcross + a Set allocation per turn on the common case.
  if (!found.text.includes("/")) return messages;

  // Registry-aware parse: unknown slash tokens (e.g. typos like `/xyz`) flow
  // through as user content and never reach the validator — no spurious
  // `skill_not_found` failure block surfaces to the model. Validation failures
  // (skills disabled, gate filter) are unaffected.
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
  if (skills.length === 0) return messages;

  const validation = await validateUserSkills({ skills, context, toolKeys: params.toolKeys, log });

  const { activated, failures } = validation;
  if (activated.length === 0 && failures.length === 0) {
    return messages;
  }

  // Rollup log — once per turn, both successes and failures so dashboards
  // can correlate user requests with downstream view_skill loads.
  log.info("skill.user_activation_applied", {
    taskId: context.taskId,
    activated,
    failures: failures.map((f) => ({ skill: f.skillName, code: f.code })),
  });

  const newText = buildInjectedText(activated, failures, cleanText);
  return replaceTextPart(messages, found.msgIndex, found.partIndex, newText);
}
