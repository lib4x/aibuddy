import type { MessageData } from "@zapvol/common";

export interface AgentTransport {
  send(options: { messages: MessageData[]; chatId: string; abortSignal?: AbortSignal }): Promise<Response>;
}
