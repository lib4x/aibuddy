import type { ProactiveAssessment, ProactiveValidationIssue } from "@aibuddy/common";

export const CHAT_REMINDER_EXCLUSIONS = ["external.send", "task.create", "chat.wake", "task.append_input"] as const;
export const CHAT_REMINDER_STOPS = ["human_hold", "authorization_revoked", "state_changed"] as const;

/** The adapter only guarantees local reminder persistence, never completion of arbitrary work described in prose. */
export function validateChatReminderContract(
  decision: ProactiveAssessment,
  scopeId: string,
): ProactiveValidationIssue[] {
  const contract = decision.action_contract;
  if (
    decision.decision !== "act" ||
    !contract ||
    contract.scope.length !== 1 ||
    contract.scope[0] !== scopeId ||
    contract.allowed_actions.length !== 1 ||
    contract.allowed_actions[0] !== "chat.remind" ||
    contract.completion_conditions.length !== 1 ||
    contract.completion_conditions[0] !== "chat.reminder.persisted" ||
    CHAT_REMINDER_EXCLUSIONS.some((action) => !contract.excluded_actions.includes(action)) ||
    CHAT_REMINDER_STOPS.some((condition) => !contract.stop_conditions.includes(condition))
  ) {
    return [
      {
        code: "unsupported_contract",
        path: "action_contract",
        message: "Only the chat.reminder.v1 local reminder contract is supported",
      },
    ];
  }
  return [];
}
