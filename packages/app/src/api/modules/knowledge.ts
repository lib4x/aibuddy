import type {
  ImportKnowledgeDocumentInput,
  KnowledgeDocument,
  KnowledgeScope,
  PublishKnowledgeDocumentResult,
  ReviewKnowledgeDocumentInput,
} from "@aibuddy/common";
import { isPreviewableOriginalType, OPAQUE_MEDIA_TYPE } from "@aibuddy/common";
import type { SearchDocsOutput } from "@aibuddy/common/tools/knowledge.tool";

import type { KnowledgeClient, KnowledgeUploadOptions } from "../../contracts/knowledge.contract";
import { getAuthToken } from "../auth-token";
import type { RequestFn } from "../request";

export function createKnowledgeModule(request: RequestFn, baseURL: string): KnowledgeClient {
  return {
    listDocuments: (scope?: KnowledgeScope) =>
      request<KnowledgeDocument[]>(`/api/knowledge/documents${scope ? `?scope=${scope}` : ""}`),

    listAllDocuments: () => request<KnowledgeDocument[]>("/api/knowledge/admin/documents"),

    getDocument: (id: string) => request<KnowledgeDocument>(`/api/knowledge/documents/${id}`),

    importDocument: (input: ImportKnowledgeDocumentInput) =>
      request<KnowledgeDocument>("/api/knowledge/documents", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    uploadDocument: (file: File, opts: KnowledgeUploadOptions = {}) => {
      const form = new FormData();
      form.append("file", file);
      for (const key of ["title", "scope", "docNumber", "revision", "category"] as const) {
        const value = opts[key];
        if (value) form.append(key, value);
      }
      return request<KnowledgeDocument>("/api/knowledge/documents/upload", { method: "POST", body: form });
    },

    retryConversion: (id: string) =>
      request<KnowledgeDocument>(`/api/knowledge/documents/${id}/convert`, { method: "POST" }),

    publish: (id: string) =>
      request<PublishKnowledgeDocumentResult>(`/api/knowledge/documents/${id}/publish`, { method: "POST" }),

    listRevisions: (id: string) => request<KnowledgeDocument[]>(`/api/knowledge/documents/${id}/revisions`),

    // Raw byte stream (not a Result envelope) — bypass `request` and fetch directly with auth,
    // prefixed with the same base the api client uses (prod → API domain; dev → "" + proxy).
    originalObjectUrl: async (id: string) => {
      const token = getAuthToken();
      const res = await fetch(`${baseURL}/api/knowledge/documents/${id}/original`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`original fetch failed: ${res.status}`);
      // The blob URL renders in the app's origin, so it may only ever be a PDF or an
      // image — anything else is re-typed opaque (never script-capable), whatever the
      // server sent.
      const blob = await res.blob();
      const type = isPreviewableOriginalType(blob.type) ? blob.type : OPAQUE_MEDIA_TYPE;
      return URL.createObjectURL(blob.slice(0, blob.size, type));
    },

    reingest: (id: string, text: string) =>
      request<KnowledgeDocument>(`/api/knowledge/documents/${id}/reingest`, {
        method: "POST",
        body: JSON.stringify({ text }),
      }),

    review: (id: string, input: ReviewKnowledgeDocumentInput) =>
      request<KnowledgeDocument>(`/api/knowledge/documents/${id}/review`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    remove: (id: string) => request<void>(`/api/knowledge/documents/${id}`, { method: "DELETE" }),

    search: (query: string, document?: string) => {
      const params = new URLSearchParams({ q: query });
      if (document) params.set("document", document);
      return request<SearchDocsOutput>(`/api/knowledge/search?${params.toString()}`);
    },
  };
}
