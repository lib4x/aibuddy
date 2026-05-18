import type { RequestFn } from "@/api/request";
import type { AITextClient } from "@/contracts/ai-text.contract";

export function createAITextModule(request: RequestFn): AITextClient {
  return {
    textAction: (data) =>
      request("/api/ai/text", {
        method: "POST",
        body: JSON.stringify(data),
      }),
  };
}
