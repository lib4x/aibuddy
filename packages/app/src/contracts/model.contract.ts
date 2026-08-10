import type { Model, ReasoningEffort } from "@aibuddy/common";

export interface CreateUserModelInput {
  provider: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  reasoningEffort?: ReasoningEffort;
}

export interface UpdateUserModelInput {
  modelId?: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPrice?: number;
  outputPrice?: number;
  reasoningEffort?: ReasoningEffort;
}

export interface ModelLookupResult {
  slug?: string;
  name?: string;
  description?: string;
  provider?: string;
  gatewayModelId?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPrice?: number;
  outputPrice?: number;
  threshold?: number;
}

export interface ModelClient {
  list(): Promise<Model[]>;
  get(slug: string): Promise<Model>;
  listUserModels(): Promise<Model[]>;
  addUserModel(input: CreateUserModelInput): Promise<Model>;
  updateUserModel(id: string, input: UpdateUserModelInput): Promise<Model>;
  removeUserModel(id: string): Promise<void>;
  lookupModel?(modelId: string): Promise<ModelLookupResult>;
}
