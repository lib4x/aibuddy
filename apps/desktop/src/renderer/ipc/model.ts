import type { Model } from "@aibuddy/common";
import type { ModelClient, ModelLookupResult } from "@aibuddy/app";

export function createModelClient(): ModelClient {
  return {
    list: (): Promise<Model[]> => window.electron.invoke("model:list"),
    get: (slug: string): Promise<Model> => window.electron.invoke("model:get", slug),
    listUserModels: (): Promise<Model[]> => window.electron.invoke("model:listUser"),
    addUserModel: (input) => window.electron.invoke("model:addUser", input),
    updateUserModel: (id: string, input: Parameters<ModelClient["updateUserModel"]>[1]) =>
      window.electron.invoke("model:updateUser", id, input),
    removeUserModel: (id: string) => window.electron.invoke("model:removeUser", id),
    lookupModel: (modelId: string): Promise<ModelLookupResult> => window.electron.invoke("model:lookup", modelId),
  };
}
