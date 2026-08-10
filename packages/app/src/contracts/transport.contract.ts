import type { MessageData } from "@aibuddy/common";

export interface AgentTransport {
  send(options: { messages: MessageData[]; chatId: string; abortSignal?: AbortSignal }): Promise<Response>;
  /** Optional custom fetch for platforms that need to intercept HTTP calls (e.g. desktop IPC). */
  customFetch?: typeof globalThis.fetch;
}
