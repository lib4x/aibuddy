import type { Model } from "@zapvol/common";
import type { ModelService } from "@zapvol/app";

export function createDesktopModelService(): ModelService {
  return {
    list: (): Promise<Model[]> => window.electron.invoke("model:list"),
    get: (slug: string): Promise<Model> => window.electron.invoke("model:get", slug),
  };
}
