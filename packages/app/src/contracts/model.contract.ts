import type { Model } from "@zapvol/common";

export interface CreateUserModelInput {
  provider: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
}

export interface UpdateUserModelInput {
  modelId?: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPrice?: number;
  outputPrice?: number;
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

export interface ModelService {
  list(): Promise<Model[]>;
  get(slug: string): Promise<Model>;
  listUserModels(): Promise<Model[]>;
  addUserModel(input: CreateUserModelInput): Promise<Model>;
  updateUserModel(id: string, input: UpdateUserModelInput): Promise<Model>;
  removeUserModel(id: string): Promise<void>;
  lookupModel?(modelId: string): Promise<ModelLookupResult>;
}
