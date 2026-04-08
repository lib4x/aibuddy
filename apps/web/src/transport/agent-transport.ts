import type { AgentTransport } from "@zapvol/app";

export function createAgentTransport(): AgentTransport {
  return {
    send({ messages, chatId, abortSignal }) {
      return fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages, chatId }),
        signal: abortSignal,
        credentials: "include",
      });
    },
  };
}
