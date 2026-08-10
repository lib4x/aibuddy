import type { Model } from "@aibuddy/common";

import type { CreateUserModelInput, ModelLookupResult, UpdateUserModelInput } from "../../contracts/model.contract";
import type { RequestFn } from "../request";

export function createModelModule(request: RequestFn) {
  return {
    list: () => request<Model[]>("/api/models"),
    get: (slug: string) => request<Model>(`/api/models/${slug}`),

    listUserModels: () => request<Model[]>("/api/models/user"),

    addUserModel: (input: CreateUserModelInput) =>
      request<Model>("/api/models/user", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateUserModel: (id: string, input: UpdateUserModelInput) =>
      request<Model>(`/api/models/user/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    removeUserModel: (id: string) => request<void>(`/api/models/user/${id}`, { method: "DELETE" }),

    lookupModel: (modelId: string) =>
      request<ModelLookupResult>(`/api/models/lookup`, {
        method: "POST",
        body: JSON.stringify({ modelId }),
      }),
  };
}
