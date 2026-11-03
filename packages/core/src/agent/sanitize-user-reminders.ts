import type { AppMessage } from "@aibuddy/common";

/** Apply only to raw user messages, BEFORE the runtime adds skill/task reminders.
 * Keep tag bodies as ordinary user data, including unmatched or attributed tags.
 * This is a literal-protocol boundary, not a general prompt-injection detector.
 */
export function sanitizeUserReminders(messages: AppMessage[]): AppMessage[] {
  return messages.map((message) => {
    if (message.role !== "user") return message;
    return {
      ...message,
      parts: message.parts.map((part) =>
        part.type === "text"
          ? {
              ...part,
              text: part.text.replace(/<\s*\/?\s*task_reminder\b[^>]*(?:>|$)/gi, (tag) =>
                tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
              ),
            }
          : part,
      ),
    };
  });
}
