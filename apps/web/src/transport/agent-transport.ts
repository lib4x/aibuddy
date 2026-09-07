import type { AgentTransport } from "@aibuddy/app";
import { getAuthToken } from "@aibuddy/app";

// Prod: absolute API base so the SSE stream hits the API domain; empty in dev → relative + proxy.
const API_URL = import.meta.env.AIBUDDY_API_URL ?? "";

export function createAgentTransport(): AgentTransport {
  return {
    send({ messages, chatId, abortSignal }) {
      const token = getAuthToken();
      return fetch(`${API_URL}/api/agent`, {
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
