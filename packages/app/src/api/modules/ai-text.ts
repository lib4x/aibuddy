import type { RequestFn } from "@/api/request";
import type { AITextService } from "@/contracts/ai-text.contract";

export function createAITextModule(request: RequestFn): AITextService {
  return {
    textAction: (data) =>
      request("/api/ai/text", {
        method: "POST",
        body: JSON.stringify(data),
      }),
  };
}
