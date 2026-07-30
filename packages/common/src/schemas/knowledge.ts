import { z } from "zod";

export const knowledgeScopeSchema = z.enum(["system", "personal"]);

/** Import a document (POST /knowledge/documents) — normalized then queued for review. */
export const importKnowledgeDocumentSchema = z.object({
  scope: knowledgeScopeSchema,
  title: z.string().trim().min(1, "Title is required"),
  source: z.string().optional(),
  text: z.string().trim().min(1, "Document text is required"),
});

/** Re-run normalization on an existing document with fresh text. */
export const reingestKnowledgeDocumentSchema = z.object({
  text: z.string().trim().min(1, "Document text is required"),
});

export const knowledgeDocumentStatusSchema = z.enum(["pending", "ready", "rejected"]);

/**
 * The human-review action: optionally edit the normalized Markdown / summary,
 * and/or move the review status (publish → `ready`, send back → `rejected`).
 * All fields optional so the reviewer can edit, publish, or both in one call.
 */
export const reviewKnowledgeDocumentSchema = z.object({
  markdown: z.string().min(1, "Markdown cannot be empty").optional(),
  summary: z.string().trim().optional(),
  status: knowledgeDocumentStatusSchema.optional(),
});

/** Filter the document library by scope. */
export const knowledgeListQuerySchema = z.object({
  scope: knowledgeScopeSchema.optional(),
});

/** Reviewer "test retrieval" — grep the caller's visible docs (optionally one). */
export const knowledgeSearchQuerySchema = z.object({
  q: z.string().trim().min(1, "Query is required"),
  document: z.string().optional(),
});
