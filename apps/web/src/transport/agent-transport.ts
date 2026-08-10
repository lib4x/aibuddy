import type { AgentTransport } from "@aibuddy/app";
import { getAuthToken } from "@aibuddy/app";

export function createAgentTransport(): AgentTransport {
  return {
    send({ messages, chatId, abortSignal }) {
      const token = getAuthToken();
      return fetch("/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ messages, chatId }),
        signal: abortSignal,
        credentials: "include",
      });
    },
  };
}
