import type { CreateUserModelInput, Model, UpdateUserModelInput } from "@aibuddy/common";

// Re-exported so existing consumers can keep importing these from the contract /
// @aibuddy/app. The canonical definitions now live in @aibuddy/common so that
// @aibuddy/core's ModelService can reference the same input shapes.
export type { CreateUserModelInput, UpdateUserModelInput };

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
  cacheWritePrice?: number;
  cacheReadPrice?: number;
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
