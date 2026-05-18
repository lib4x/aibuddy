import type { AITextRequest, AITextResult } from "@zapvol/common";

export interface AITextClient {
  textAction(data: AITextRequest): Promise<AITextResult>;
}
