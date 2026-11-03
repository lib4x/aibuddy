import type { EventTrigger } from "../types/trigger";

export const CHAT_ACTIVITY_EVENT = "chat.activity";
export const CHAT_NUDGE_TRIGGER: EventTrigger = {
  id: "chat.nudge.v1",
  eventType: CHAT_ACTIVITY_EVENT,
  eventVersion: 1,
  handler: "chat.nudge",
  delayMs: 5 * 60_000,
  debounce: true,
};
