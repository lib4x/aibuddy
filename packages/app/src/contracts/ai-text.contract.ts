import type { AITextRequest, AITextResult } from "@zapvol/common";

export interface AITextService {
  textAction(data: AITextRequest): Promise<AITextResult>;
}
