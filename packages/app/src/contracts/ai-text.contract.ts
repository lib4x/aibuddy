import type { AITextRequest, AITextResult } from "@aibuddy/common";

export interface AITextClient {
  textAction(data: AITextRequest): Promise<AITextResult>;
}
