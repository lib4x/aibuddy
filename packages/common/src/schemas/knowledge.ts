import { z } from "zod";

export const knowledgeScopeSchema = z.enum(["system", "personal"]);

/** Longest document text accepted inline (JSON import / reingest) — a few hundred pages of prose. */
export const KNOWLEDGE_MAX_TEXT_CHARS = 5_000_000;

const documentText = z
  .string()
  .trim()
  .min(1, "Document text is required")
  .max(KNOWLEDGE_MAX_TEXT_CHARS, "The document text is too long");

/** Import a document (POST /knowledge/documents) — normalized then queued for review. */
export const importKnowledgeDocumentSchema = z.object({
  scope: knowledgeScopeSchema,
  title: z.string().trim().min(1, "Title is required").max(200),
  source: z.string().max(500).optional(),
  text: documentText,
});

/** Re-run normalization on an existing document with fresh text. */
export const reingestKnowledgeDocumentSchema = z.object({
  text: documentText,
});

export const knowledgeDocumentStatusSchema = z.enum([
  "converting",
  "failed",
  "pending",
  "ready",
  "rejected",
  "superseded",
]);

/** The statuses a reviewer may set directly — converting / failed / superseded are system-driven. */
export const knowledgeReviewStatusSchema = z.enum(["pending", "ready", "rejected"]);

/** Optional short metadata text: trimmed, empty → null (clears the field). */
const metaText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();

/** Controlled-document metadata — shared by review + upload. */
export const knowledgeDocumentMetaSchema = z.object({
  docNumber: metaText(64),
  revision: metaText(32),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .nullable()
    .optional(),
  category: metaText(64),
});

/**
 * The human-review action: optionally edit the normalized Markdown / summary /
 * controlled metadata, and/or move the review status (publish → `ready`, send
 * back → `rejected`). All fields optional so the reviewer can edit, publish, or
 * both in one call.
 */
export const reviewKnowledgeDocumentSchema = knowledgeDocumentMetaSchema.extend({
  markdown: z.string().min(1, "Markdown cannot be empty").optional(),
  summary: z.string().trim().optional(),
  status: knowledgeReviewStatusSchema.optional(),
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
