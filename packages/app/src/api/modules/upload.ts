import type { RequestFn } from "@/api/request";
import type { UploadClient, UploadResult } from "@/contracts/upload.contract";

export function createUploadModule(request: RequestFn): UploadClient {
  return {
    uploadFile: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return request<UploadResult>("/api/upload", { method: "POST", body: form });
    },
  };
}
