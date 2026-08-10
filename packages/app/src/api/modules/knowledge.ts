import type {
  ImportKnowledgeDocumentInput,
  KnowledgeDocument,
  KnowledgeScope,
  ReviewKnowledgeDocumentInput,
} from "@aibuddy/common";
import type { SearchDocsOutput } from "@aibuddy/common/tools/knowledge.tool";

import type { RequestFn } from "../request";

export function createKnowledgeModule(request: RequestFn) {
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

    uploadDocument: (file: File, opts?: { title?: string; scope?: KnowledgeScope }) => {
      const form = new FormData();
      form.append("file", file);
      if (opts?.title) form.append("title", opts.title);
      if (opts?.scope) form.append("scope", opts.scope);
      return request<KnowledgeDocument>("/api/knowledge/documents/upload", { method: "POST", body: form });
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
