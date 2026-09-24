import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { ImportKnowledgeDocumentInput, KnowledgeScope, ReviewKnowledgeDocumentInput } from "@aibuddy/common";

import { useKnowledgeClient, useKnowledgeClientOptional } from "../../context/service-context";
import type { KnowledgeUploadOptions } from "../../contracts/knowledge.contract";
import { isProcessing } from "../../lib/knowledge";

/**
 * The KB-map summary is generated server-side fire-and-forget AFTER import/upload
 * returns, so the immediate refetch won't have it yet. Schedule one more shortly
 * after to surface it — a bounded one-shot, not a persistent poll (the server's
 * summarizer timeout caps the wait; slow/failed cases fall back to manual refresh).
 */
const SUMMARY_SETTLE_MS = 6000;
function scheduleSummaryRefetch(queryClient: QueryClient) {
  setTimeout(() => {
    void queryClient.invalidateQueries({ queryKey: ["knowledge"] });
  }, SUMMARY_SETTLE_MS);
}

export function useKnowledgeDocuments(scope?: KnowledgeScope) {
  // Shared hook (used by the composer's CapabilityBar on both platforms). Desktop
  // has no knowledge client → the query is disabled and yields []; web runs as before.
  const knowledge = useKnowledgeClientOptional();
  return useQuery({
    queryKey: ["knowledge", "documents", scope ?? "personal"],
    queryFn: async () => (knowledge ? knowledge.listDocuments(scope) : []),
    enabled: Boolean(knowledge),
    refetchInterval: (query) => (query.state.data?.some(isProcessing) ? 3000 : false),
  });
}

/**
 * Composer loadout source — the docs a user can attach to a task: every `ready`
 * document across system + personal scopes (only `ready` docs are agent-visible).
 * Merges the two scope queries; each is cached independently.
 */
export function useAttachableKnowledgeDocuments() {
  const system = useKnowledgeDocuments("system");
  const personal = useKnowledgeDocuments("personal");
  return useMemo(
    () => [...(system.data ?? []), ...(personal.data ?? [])].filter((d) => d.status === "ready"),
    [system.data, personal.data],
  );
}

/** Admin review backend — every document across all owners + scopes. */
export function useAllKnowledgeDocuments() {
  const knowledge = useKnowledgeClient();
  return useQuery({
    queryKey: ["knowledge", "admin", "documents"],
    queryFn: () => knowledge.listAllDocuments(),
    refetchInterval: (query) => (query.state.data?.some(isProcessing) ? 3000 : false),
  });
}

export function useKnowledgeDocument(id: string) {
  const knowledge = useKnowledgeClient();
  return useQuery({
    queryKey: ["knowledge", "document", id],
    queryFn: () => knowledge.getDocument(id),
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data && isProcessing(query.state.data) ? 3000 : false),
  });
}

export function useImportKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ImportKnowledgeDocumentInput) => knowledge.importDocument(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["knowledge", "documents"] });
      scheduleSummaryRefetch(queryClient);
    },
  });
}

export function useUploadKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, ...opts }: { file: File } & KnowledgeUploadOptions) => knowledge.uploadDocument(file, opts),
    onSuccess: () => {
      // Prefix match — refreshes both the scoped libraries and the admin list.
      void queryClient.invalidateQueries({ queryKey: ["knowledge"] });
      scheduleSummaryRefetch(queryClient);
    },
  });
}

export function useReingestKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => knowledge.reingest(id, text),
    // Prefix match — the scoped libraries, the admin list, the doc itself and its revisions.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["knowledge"] }),
  });
}

export function useReviewKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ReviewKnowledgeDocumentInput }) => knowledge.review(id, input),
    // Prefix match — the scoped libraries, the admin list, the doc itself and its revisions.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["knowledge"] }),
  });
}

export function useRetryKnowledgeConversion() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => knowledge.retryConversion(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["knowledge"] }),
  });
}

/** Publish → ready. Supersedes the previous revision, so every knowledge query is refreshed. */
export function usePublishKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => knowledge.publish(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["knowledge"] }),
  });
}

/** All revisions sharing a document's number, newest first. */
export function useKnowledgeRevisions(id: string, enabled = true) {
  const knowledge = useKnowledgeClient();
  return useQuery({
    queryKey: ["knowledge", "revisions", id],
    queryFn: () => knowledge.listRevisions(id),
    enabled: Boolean(id) && enabled,
  });
}

/**
 * Object URL for a document's uploaded original (PDF / image), revoked when the
 * query is replaced or the component unmounts. Disabled for text imports.
 */
export function useKnowledgeOriginalUrl(id: string, enabled: boolean) {
  const knowledge = useKnowledgeClient();
  const query = useQuery({
    queryKey: ["knowledge", "original", id],
    queryFn: () => knowledge.originalObjectUrl(id),
    enabled: Boolean(id) && enabled,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  const url = query.data;
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return query;
}

export function useRemoveKnowledgeDocument() {
  const knowledge = useKnowledgeClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => knowledge.remove(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["knowledge"] }),
  });
}

/**
 * Test retrieval — grep the caller's visible docs (all, or one by title). Mirrors
 * the agent's search_docs. Pass a pre-debounced `query`; disabled while it's blank.
 */
export function useKnowledgeSearch(query: string, document?: string) {
  const knowledge = useKnowledgeClient();
  const trimmed = query.trim();
  return useQuery({
    queryKey: ["knowledge", "search", trimmed, document ?? null],
    queryFn: () => knowledge.search(trimmed, document),
    enabled: trimmed.length > 0,
    staleTime: 30_000,
  });
}
