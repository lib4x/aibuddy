export type ChatWakeActionStatus = "pending" | "accepted" | "running" | "succeeded" | "failed" | "cancelled";

export interface ChatWakeAction {
  id: string;
  conversationId: string;
  userId: string;
  agentId: string;
  reminder: string;
}
