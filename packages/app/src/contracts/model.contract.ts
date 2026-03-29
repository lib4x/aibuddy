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

export interface ModelService {
  list(): Promise<Model[]>;
  get(slug: string): Promise<Model>;
  listUserModels(): Promise<Model[]>;
  addUserModel(input: CreateUserModelInput): Promise<Model>;
  removeUserModel(id: string): Promise<void>;
}
