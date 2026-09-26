/**
 * Knowledge service — agentic search over clean Markdown.
 *
 * Two responsibilities, one service:
 *
 *  1. Management (routes) — import raw text, normalize it to Markdown + a heading
 *     outline + a summary, hold it `pending` for human review, then publish it
 *     `ready`. Only `ready` documents are visible to the agent, so a bad import
 *     never pollutes retrieval.
 *
 *  2. Navigation (agent tools) — read_doc / grep_docs / read_section over the
 *     caller's visible set (all `system` docs + own `personal` docs, `ready`
 *     only). The logic lives here; the tools are thin adapters. No chunks, no
 *     vectors — the agent walks the Markdown by structure, like a code repo.
 *
 * Text (Markdown / plain) ingestion runs inline during import/reingest — it's just
 * parse-outline + an optional summary. Binary originals (PDF / scans / Office) take
 * an async path: store the original → `converting` → a queued job runs the
 * `DocumentConverter` → page-anchored Markdown → `pending`. Both converge on the same
 * review gate. `summarizer` (optional) generates the 1–2 line KB-map summary at
 * ingest; absent → the reviewer writes it by hand.
 *
 * Controlled documents: docs sharing a `docNumber` (same scope + owner) are
 * revisions of one file. Publishing a revision supersedes the previous `ready` one
 * atomically, so the agent only ever sees the current revision.
 */

import type {
  ImportKnowledgeDocumentInput,
  KnowledgeConversion,
  KnowledgeDocInfo,
  KnowledgeDocument,
  KnowledgeDocumentMeta,
  KnowledgeOriginalFile,
  KnowledgeReviewStatus,
  KnowledgeScope,
  PublishKnowledgeDocumentResult,
} from "@aibuddy/common";
import { buildKnowledgeCitation, originalMediaTypeFor } from "@aibuddy/common";
import type {
  ReadDocOutput,
  ReadSectionOutput,
  SearchDocsHit,
  SearchDocsOutput,
} from "@aibuddy/common/tools/knowledge.tool";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { DocumentConverter } from "./document-converter";
import { assemblePagedMarkdown, inferNumberedHeadings, toPageInfos } from "./document-converter";
import { extractText, isTextUpload } from "./knowledge-extract";
import {
  buildDocSearchIndex,
  pageAtLine,
  pageLines,
  parseOutline,
  rankIndexedSections,
  resolveSection,
  type DocSearchIndex,
} from "./knowledge-outline";
import type { KnowledgeDocumentHeader, KnowledgeListFilter, KnowledgeRepository } from "./knowledge-repository";

const log = getLogger("knowledge-service");

/**
 * v1 accepts standard Markdown only, so ingestion does not clean up dirty text —
 * it just normalizes line endings and trims, keeping the author's structure
 * verbatim (what the agent reads is exactly what was submitted).
 */
function tidyMarkdown(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

/** Max ranked section hits returned by one search before signalling `truncated`. */
const SEARCH_HIT_CAP = 20;
/** Max sections scored per document (keeps a single huge doc from flooding the ranking). */
const SEARCH_PER_DOC_CAP = 8;
/**
 * Search indexes kept per service instance, beyond the currently searched set. Only
 * entries outside the set being searched are ever evicted, so a large base still
 * searches whole — this bounds what lingers from superseded / deleted / other users' docs.
 */
const SEARCH_INDEX_CACHE_MAX = 2000;
/** read_doc intro (text before the first heading) is clipped to this. */
const INTRO_CHARS = 600;
/** A `<!-- page:N -->` anchor line (converted originals). */
const PAGE_ANCHOR_LINE = /^\s*<!-- page:\d+ -->\s*$/;
/**
 * Upper bound for one uploaded original — a long scanned manual is tens of MB. The
 * converter may set a lower one (`DocumentConverter.maxBytes`); the upload route caps
 * the request body just above this, so nothing larger is ever buffered.
 */
export const KNOWLEDGE_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** Upper bound for an uploaded Markdown / text file (decoded and normalized in-process). */
const MAX_TEXT_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Summary generator port. Wired at the composition root to a cheap model via
 * `aiGenerateText`; kept as a port so the service carries no model knowledge and
 * stays unit-testable. Absent → summaries are authored during human review.
 */
export interface KnowledgeSummarizer {
  summarize(input: { title: string; markdown: string }): Promise<string>;
}

/**
 * Where binary originals are kept. A structural subset of core's `FileStorage`, so
 * the server's R2 / local impls satisfy it directly (no dependency on core).
 */
export interface KnowledgeFileStore {
  store(buffer: Buffer, filename: string, options?: { prefix?: string; mediaType?: string }): Promise<{ path: string }>;
  read(path: string): Promise<Buffer | null>;
}

/** Runs `runConversion` off the request path — a BullMQ job on server, inline elsewhere. */
export interface KnowledgeConversionQueue {
  enqueue(documentId: string): void;
}

/** The binary-upload pipeline. Present as a whole or not at all (text-only deployment). */
export interface KnowledgeConversionDeps {
  converter: DocumentConverter;
  files: KnowledgeFileStore;
  queue: KnowledgeConversionQueue;
}

export interface KnowledgeServiceDeps {
  summarizer?: KnowledgeSummarizer;
  /** Absent → only Markdown / plain-text uploads are accepted. */
  conversion?: KnowledgeConversionDeps;
}

/** A raw file upload — text goes inline, a convertible binary goes through the pipeline. */
export interface ImportKnowledgeFileParams {
  scope: KnowledgeScope;
  /** Defaults to the filename without its extension. */
  title?: string;
  filename: string;
  mediaType: string | null;
  bytes: Uint8Array;
  meta?: KnowledgeDocumentMeta;
}

export interface ReviewKnowledgeDocumentParams extends KnowledgeDocumentMeta {
  markdown?: string;
  summary?: string;
  status?: KnowledgeReviewStatus;
}

/** The stored original plus its bytes — served to the review UI + citation viewer. */
export interface KnowledgeOriginal {
  file: KnowledgeOriginalFile;
  bytes: Buffer;
}

const EMPTY_CONVERSION: KnowledgeConversion = {
  engine: null,
  pageCount: null,
  pages: [],
  error: null,
  convertedAt: null,
};

/** Statuses from which a document can be published. */
const PUBLISHABLE = new Set(["pending", "rejected", "ready"]);

function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").trim() || filename;
}

function extensionOf(filename: string): string {
  const m = /\.[^.]+$/.exec(filename);
  return m ? m[0].toLowerCase() : "";
}

function toDocInfo(doc: KnowledgeDocumentHeader): KnowledgeDocInfo {
  return {
    id: doc.id,
    scope: doc.scope,
    title: doc.title,
    summary: doc.summary,
    sectionCount: doc.sectionCount,
    status: doc.status,
    docNumber: doc.docNumber,
    revision: doc.revision,
    category: doc.category,
  };
}

/** The ready-made citation link the tools hand the agent for one section of a doc. */
function citationFor(
  doc: Pick<KnowledgeDocument, "id" | "title" | "docNumber" | "revision">,
  section: string | null,
  page: number | null,
): string {
  return buildKnowledgeCitation({
    documentId: doc.id,
    title: doc.title,
    docNumber: doc.docNumber,
    revision: doc.revision,
    section,
    page,
  });
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/**
 * Public contract of the knowledge service — the stable surface routes, agent
 * tools, and the task-scoped wrapper consume. Authored first; both
 * `createKnowledgeService` and `createScopedKnowledgeService` must satisfy it.
 */
export interface KnowledgeService {
  // ── Management (routes) ──
  /** Create the record, ingest inline, and return it populated. */
  importDocument(input: ImportKnowledgeDocumentInput, ownerId: string | null): Promise<KnowledgeDocument>;
  /**
   * Import an uploaded file. Text → inline ingest (returns `pending`); a convertible
   * binary → original stored + conversion queued (returns `converting`).
   */
  importFile(params: ImportKnowledgeFileParams, ownerId: string | null): Promise<KnowledgeDocument>;
  /** Convert a `converting` document's original — the queued job body. Never throws; failure → `failed`. */
  runConversion(id: string): Promise<void>;
  /** Re-queue a `failed` conversion. */
  retryConversion(id: string): Promise<KnowledgeDocument>;
  /** Publish → `ready`, superseding the previous revision of the same docNumber. */
  publish(id: string): Promise<PublishKnowledgeDocumentResult>;
  /** All revisions of this document's docNumber (just itself when uncontrolled), newest first. */
  listRevisions(id: string): Promise<KnowledgeDocument[]>;
  /** The uploaded original's bytes; 404 for text imports. */
  readOriginal(id: string): Promise<KnowledgeOriginal>;
  /** Re-run normalization with fresh text — back to `pending`, regenerates the summary. */
  reingest(id: string, text: string): Promise<KnowledgeDocument>;
  /**
   * Reviewer edits normalized Markdown / summary / controlled metadata / status;
   * re-parses the outline when markdown changes. `status: "ready"` publishes.
   */
  review(id: string, patch: ReviewKnowledgeDocumentParams): Promise<KnowledgeDocument>;
  listDocuments(filter: KnowledgeListFilter): Promise<KnowledgeDocument[]>;
  getDocument(id: string): Promise<KnowledgeDocument>;
  remove(id: string): Promise<void>;

  // ── Navigation (agent tools) ──
  /** KB map of visible ready docs, optionally narrowed to `allowedIds`. */
  listForAgent(userId: string, allowedIds?: readonly string[]): Promise<KnowledgeDocInfo[]>;
  /** read_doc — open a visible document's outline (summary + sections). */
  readDoc(userId: string, title: string, allowedIds?: readonly string[]): Promise<ReadDocOutput>;
  /** search_docs — ranked keyword search over sections across visible docs. */
  search(userId: string, query: string, document?: string, allowedIds?: readonly string[]): Promise<SearchDocsOutput>;
  /** read_section — one bounded unit (section / subsection / one page of a long section). */
  readSection(
    userId: string,
    document: string,
    section: string,
    cursor?: number,
    allowedIds?: readonly string[],
  ): Promise<ReadSectionOutput>;
}

export function createKnowledgeService(repo: KnowledgeRepository, deps: KnowledgeServiceDeps = {}): KnowledgeService {
  const { summarizer, conversion } = deps;

  /**
   * Parse the submitted Markdown → outline, persist it, then hold `pending` for
   * review. Idempotent (safe to re-run).
   *
   * Content is written FIRST and awaited — that alone makes the document readable
   * and clears the UI's "processing" state. The summary (a model call feeding the
   * agent's KB map) is a best-effort enhancement fired afterwards: it must never
   * block or undo the content write, so a slow / failed / hung summary can't leave
   * the document stuck empty.
   */
  /**
   * Generate + persist the KB-map summary, fire-and-forget. Re-checks at write
   * time so a slow call can't (a) write to a doc deleted mid-generation or
   * (b) clobber a summary an admin authored during the window. `force` (reingest)
   * overwrites regardless — the content changed, so any prior summary is stale.
   */
  async function refreshSummary(documentId: string, title: string, markdown: string, force: boolean): Promise<void> {
    if (!summarizer) return;
    try {
      const summary = await summarizer.summarize({ title, markdown });
      const current = await repo.getDocument(documentId);
      if (!current) return; // deleted during generation
      if (!force && current.summary) return; // an admin / earlier write won the race
      await repo.updateDocument(documentId, { summary });
    } catch (error) {
      log.warn("knowledge.summary_failed", { documentId, error: String(error) });
    }
  }

  async function ingestDocument(
    documentId: string,
    text: string,
    opts: { regenerateSummary?: boolean } = {},
  ): Promise<void> {
    const document = await repo.getDocument(documentId);
    if (!document) {
      log.warn("knowledge.ingest_orphan", { documentId }); // deleted before the job ran
      return;
    }

    const markdown = tidyMarkdown(text);
    const outline = parseOutline(markdown);
    // On reingest the content changed, so drop the now-stale summary immediately
    // (refreshSummary regenerates it below) rather than showing it against new text.
    await repo.updateDocument(documentId, {
      markdown,
      outline,
      status: "pending",
      ...(opts.regenerateSummary ? { summary: null } : {}),
    });
    log.info("knowledge.ingested", { documentId, sections: outline.length });
    await autoPublishPersonal(documentId);
    // Advisory quality signal: a doc with body but no headings yields an empty
    // outline, so the agent can't navigate it by section (the funnel collapses to
    // whole-doc reads). Surface it for the reviewer; never block the import.
    if (markdown && outline.length === 0) {
      log.warn("knowledge.no_headings", { documentId, title: document.title });
    }

    // Best-effort summary — don't await (keeps import snappy). Generate on a fresh
    // import (no summary yet) or when the caller forces a refresh (reingest).
    const shouldSummarize = summarizer && markdown && (opts.regenerateSummary || !document.summary);
    if (shouldSummarize) void refreshSummary(documentId, document.title, markdown, opts.regenerateSummary ?? false);
  }

  async function getById(id: string): Promise<KnowledgeDocument> {
    const document = await repo.getDocument(id);
    if (!document) throw AppError.notFound("Knowledge document not found");
    return document;
  }

  /**
   * The visible ready document `ref` names — its id (what every search hit carries),
   * else its exact title, else its document number (case-insensitive) — looked up
   * only within the task's attached set. Null when nothing matches. An ambiguous title
   * or number (a shared 员工手册 and a personal copy of it) throws, listing each
   * candidate's id, so the agent re-addresses one instead of silently reading the
   * wrong document.
   */
  async function findVisibleDoc(
    userId: string,
    ref: string,
    allowedIds?: readonly string[],
  ): Promise<KnowledgeDocument | null> {
    const needle = ref.trim();
    const headers = (await repo.listVisibleReadyHeaders(userId)).filter(
      (d) => !allowedIds || allowedIds.includes(d.id),
    );
    const byId = headers.filter((d) => d.id === needle);
    const byTitle = headers.filter((d) => d.title === needle);
    const byNumber = headers.filter((d) => d.docNumber?.toLowerCase() === needle.toLowerCase());
    const matches = byId.length ? byId : byTitle.length ? byTitle : byNumber;
    if (matches.length > 1) {
      const candidates = matches
        .map((d) => `${d.id} (${d.scope}${d.docNumber ? `, ${d.docNumber}` : ""}${d.revision ? ` ${d.revision}` : ""})`)
        .join("; ");
      throw AppError.validation(`"${ref}" matches ${matches.length} documents — pass one's documentId: ${candidates}`);
    }
    return matches[0] ? repo.getDocument(matches[0].id) : null;
  }

  // Search indexes by document id, valid while the document's `updatedAt` is unchanged.
  // A warm search reads only headers; bodies are fetched for cache misses alone.
  const searchIndexes = new Map<string, { updatedAt: number; index: DocSearchIndex }>();

  /** The search index of each header's document — cached, else fetched + built. Deleted-since docs drop out. */
  async function loadSearchIndexes(
    headers: readonly KnowledgeDocumentHeader[],
  ): Promise<{ header: KnowledgeDocumentHeader; index: DocSearchIndex }[]> {
    const stale = headers.filter((h) => searchIndexes.get(h.id)?.updatedAt !== h.updatedAt).map((h) => h.id);
    if (stale.length) {
      for (const doc of await repo.listDocumentsByIds(stale)) {
        searchIndexes.set(doc.id, { updatedAt: doc.updatedAt, index: buildDocSearchIndex(doc) });
      }
      const wanted = new Set(headers.map((h) => h.id));
      for (const id of searchIndexes.keys()) {
        if (searchIndexes.size <= wanted.size + SEARCH_INDEX_CACHE_MAX) break;
        if (!wanted.has(id)) searchIndexes.delete(id);
      }
    }
    return headers.flatMap((header) => {
      const entry = searchIndexes.get(header.id);
      return entry ? [{ header, index: entry.index }] : [];
    });
  }

  function assertScopeOwner(scope: KnowledgeScope, ownerId: string | null): void {
    if (scope === "system" && ownerId !== null) {
      throw AppError.validation("System documents have no owner");
    }
    if (scope === "personal" && ownerId === null) {
      throw AppError.validation("Personal documents require an owner");
    }
  }

  async function importText(
    input: ImportKnowledgeDocumentInput,
    ownerId: string | null,
    meta: KnowledgeDocumentMeta = {},
  ): Promise<KnowledgeDocument> {
    // Guard before insert so an empty upload can't create a doc stuck at
    // pending + empty markdown (the upload route bypasses schema validation).
    if (!input.text.trim()) {
      throw AppError.validation("The document is empty — nothing to import.");
    }
    assertScopeOwner(input.scope, ownerId);
    const document = await repo.insertDocument({
      scope: input.scope,
      ownerId,
      title: input.title,
      source: input.source ?? null,
      ...meta,
    });
    await ingestDocument(document.id, input.text);
    return (await repo.getDocument(document.id)) ?? document;
  }

  /** Record a conversion failure on the document (no-op if it was deleted meanwhile). */
  async function failConversion(doc: KnowledgeDocument, error: string): Promise<void> {
    if (!(await repo.getDocument(doc.id))) return;
    await repo.updateDocument(doc.id, {
      status: "failed",
      conversion: { ...(doc.conversion ?? EMPTY_CONVERSION), error },
    });
    log.warn("knowledge.conversion_failed", { documentId: doc.id, error });
  }

  /**
   * Personal documents skip the review gate: only their owner ever sees them, so there
   * is nobody to review for, and the owner uploading it is the approval. Published as
   * soon as the content lands; one that can't publish yet (no content) stays `pending`
   * for its owner. System documents always wait for an admin.
   */
  async function autoPublishPersonal(documentId: string): Promise<void> {
    const doc = await repo.getDocument(documentId);
    if (doc?.scope !== "personal" || doc.status !== "pending") return;
    try {
      await publish(documentId);
    } catch (error) {
      log.info("knowledge.auto_publish_skipped", { documentId, reason: String(error) });
    }
  }

  async function publish(id: string): Promise<PublishKnowledgeDocumentResult> {
    const doc = await getById(id);
    if (!PUBLISHABLE.has(doc.status)) {
      throw AppError.validation(`A ${doc.status} document can't be published`);
    }
    if (!doc.markdown.trim()) {
      throw AppError.validation("The document has no content to publish");
    }
    // Revision discipline is for the shared, controlled base; a personal doc's number
    // still supersedes its owner's earlier upload, but needs no revision paperwork.
    if (doc.scope === "system" && doc.docNumber && (!doc.revision || !doc.effectiveDate)) {
      throw AppError.validation("A controlled document needs a revision and an effective date before publishing");
    }
    const result = await repo.publishDocument(id);
    log.info("knowledge.published", {
      documentId: id,
      docNumber: doc.docNumber,
      revision: doc.revision,
      supersededIds: result.supersededIds,
    });
    return result;
  }

  return {
    // ── Management (routes) ──────────────────────────────────────────────

    /** Create the record, ingest inline, and return it populated. */
    importDocument(input: ImportKnowledgeDocumentInput, ownerId: string | null): Promise<KnowledgeDocument> {
      return importText(input, ownerId);
    },

    async importFile(params: ImportKnowledgeFileParams, ownerId: string | null): Promise<KnowledgeDocument> {
      const { scope, filename, mediaType, bytes, meta = {} } = params;
      const title = params.title?.trim() || titleFromFilename(filename);

      if (isTextUpload(mediaType, filename)) {
        if (bytes.byteLength > MAX_TEXT_UPLOAD_BYTES) {
          throw AppError.validation(`Text files are limited to ${MAX_TEXT_UPLOAD_BYTES / 1024 / 1024} MB.`);
        }
        const text = extractText(bytes, mediaType, filename);
        return importText({ scope, title, source: filename, text }, ownerId, meta);
      }
      if (!conversion) {
        throw AppError.validation(
          "This deployment accepts Markdown or plain-text files only — PDF / scan / Office conversion is not configured.",
        );
      }
      if (!conversion.converter.accepts(filename)) {
        throw AppError.validation(
          "This file type can't be converted on this deployment. Upload a PDF, a scanned image (PNG / JPG), Markdown or plain text.",
        );
      }
      if (bytes.byteLength === 0) throw AppError.validation("The file is empty — nothing to import.");
      const limit = Math.min(KNOWLEDGE_MAX_UPLOAD_BYTES, conversion.converter.maxBytes?.(filename) ?? Infinity);
      if (bytes.byteLength > limit) {
        throw AppError.validation(`This file type is limited to ${limit / 1024 / 1024} MB — split or compress it.`);
      }
      assertScopeOwner(scope, ownerId);

      const doc = await repo.insertDocument({ scope, ownerId, title, source: filename, status: "converting", ...meta });
      // Never the client-declared type — see originalMediaTypeFor.
      const type = originalMediaTypeFor(filename);
      try {
        const stored = await conversion.files.store(Buffer.from(bytes), `original${extensionOf(filename)}`, {
          prefix: `knowledge/${doc.id}`,
          mediaType: type,
        });
        await repo.updateDocument(doc.id, {
          originalFile: { path: stored.path, filename, mediaType: type, size: bytes.byteLength },
          conversion: EMPTY_CONVERSION,
        });
      } catch (error) {
        await failConversion(doc, `Could not store the original file: ${String(error)}`);
        throw error;
      }
      conversion.queue.enqueue(doc.id);
      log.info("knowledge.conversion_queued", { documentId: doc.id, filename, size: bytes.byteLength });
      return getById(doc.id);
    },

    async runConversion(id: string): Promise<void> {
      const doc = await repo.getDocument(id);
      if (!doc) {
        log.warn("knowledge.conversion_orphan", { documentId: id }); // deleted before the job ran
        return;
      }
      // Idempotent against job redelivery: only a `converting` doc is worked on.
      if (doc.status !== "converting") return;
      if (!conversion) return failConversion(doc, "Document conversion is not configured on this deployment");
      if (!doc.originalFile) return failConversion(doc, "The original file is missing");

      try {
        const bytes = await conversion.files.read(doc.originalFile.path);
        if (!bytes) throw new Error("The original file was not found in storage");
        const result = await conversion.converter.convert({
          bytes: new Uint8Array(bytes),
          mediaType: doc.originalFile.mediaType,
          filename: doc.originalFile.filename,
        });
        if (!result.pages.some((p) => p.markdown.trim())) throw new Error("No text was recognized in the file");

        if (!(await repo.getDocument(id))) return; // deleted during conversion
        // Scans often come back flat — if the engine emitted no headings at all,
        // promote numbered section lines so the doc stays navigable by section.
        const assembled = assemblePagedMarkdown(result.pages);
        const markdown = parseOutline(assembled).length ? assembled : inferNumberedHeadings(assembled);
        const outline = parseOutline(markdown);
        await repo.updateDocument(id, {
          markdown,
          outline,
          status: "pending",
          conversion: {
            engine: result.engine,
            pageCount: result.pages.length,
            pages: toPageInfos(result.pages),
            error: null,
            convertedAt: Date.now(),
          },
        });
        log.info("knowledge.converted", {
          documentId: id,
          engine: result.engine,
          pages: result.pages.length,
          sections: outline.length,
        });
        await autoPublishPersonal(id);
        if (summarizer && !doc.summary) void refreshSummary(id, doc.title, markdown, false);
      } catch (error) {
        await failConversion(doc, error instanceof Error ? error.message : String(error));
      }
    },

    async retryConversion(id: string): Promise<KnowledgeDocument> {
      const doc = await getById(id);
      if (doc.status !== "failed") throw AppError.validation("Only a failed conversion can be retried");
      if (!conversion) throw AppError.validation("Document conversion is not configured on this deployment");
      if (!doc.originalFile) throw AppError.validation("The original file is missing — upload it again");
      await repo.updateDocument(id, {
        status: "converting",
        conversion: { ...(doc.conversion ?? EMPTY_CONVERSION), error: null },
      });
      conversion.queue.enqueue(id);
      return getById(id);
    },

    publish,

    async listRevisions(id: string): Promise<KnowledgeDocument[]> {
      const doc = await getById(id);
      if (!doc.docNumber) return [doc];
      return repo.listRevisions({ scope: doc.scope, ownerId: doc.ownerId, docNumber: doc.docNumber });
    },

    async readOriginal(id: string): Promise<KnowledgeOriginal> {
      const doc = await getById(id);
      if (!doc.originalFile || !conversion) throw AppError.notFound("This document has no stored original");
      const bytes = await conversion.files.read(doc.originalFile.path);
      if (!bytes) throw AppError.notFound("The original file was not found in storage");
      return { file: doc.originalFile, bytes };
    },

    /** Re-run normalization with fresh text — sends the doc back to `pending` and
     *  regenerates the summary (the content changed, so the old one is stale). */
    async reingest(id: string, text: string): Promise<KnowledgeDocument> {
      await getById(id);
      await ingestDocument(id, text, { regenerateSummary: true });
      return getById(id);
    },

    /**
     * Reviewer edits the normalized Markdown / summary and sets the status.
     * When `markdown` changes the outline is re-parsed so anchors stay in sync.
     */
    async review(id: string, patch: ReviewKnowledgeDocumentParams): Promise<KnowledgeDocument> {
      const current = await getById(id);
      // A superseded revision is an audit record; a converting one has no content yet.
      if (current.status === "superseded" || current.status === "converting") {
        throw AppError.validation(`A ${current.status} document can't be edited`);
      }
      const { status, markdown, summary, ...meta } = patch;
      const outline = markdown !== undefined ? parseOutline(markdown) : undefined;
      const updated = await repo.updateDocument(id, {
        markdown,
        outline,
        summary,
        ...meta,
        // `ready` goes through publish (validation + supersede), never a raw status write.
        status: status === "ready" ? undefined : status,
      });
      return status === "ready" ? (await publish(id)).document : updated;
    },

    listDocuments(filter: KnowledgeListFilter): Promise<KnowledgeDocument[]> {
      return repo.listDocuments(filter);
    },

    getDocument(id: string): Promise<KnowledgeDocument> {
      return getById(id);
    },

    async remove(id: string): Promise<void> {
      await getById(id);
      await repo.deleteDocument(id);
      log.info("knowledge.removed", { documentId: id });
    },

    // ── Navigation (agent tools) ─────────────────────────────────────────

    /** The KB map rendered into read_doc's instructions — visible ready docs,
     *  optionally narrowed to `allowedIds` (the task's attached knowledge set). */
    async listForAgent(userId: string, allowedIds?: readonly string[]): Promise<KnowledgeDocInfo[]> {
      const headers = await repo.listVisibleReadyHeaders(userId);
      const scoped = allowedIds ? headers.filter((d) => allowedIds.includes(d.id)) : headers;
      return scoped.map(toDocInfo);
    },

    /** read_doc — open a visible document's outline (summary + sections). */
    async readDoc(userId: string, ref: string, allowedIds?: readonly string[]): Promise<ReadDocOutput> {
      const doc = await findVisibleDoc(userId, ref, allowedIds);
      if (!doc) throw AppError.notFound(`No knowledge document with the id, title or number "${ref}"`);
      const lines = doc.markdown.split("\n");
      const firstHeading = doc.outline[0]?.lineStart ?? lines.length;
      const introRaw = lines
        .slice(0, firstHeading)
        .filter((l) => !PAGE_ANCHOR_LINE.test(l))
        .join("\n")
        .trim();
      return {
        documentId: doc.id,
        title: doc.title,
        scope: doc.scope,
        docNumber: doc.docNumber,
        revision: doc.revision,
        effectiveDate: doc.effectiveDate,
        summary: doc.summary,
        intro: introRaw ? clip(introRaw, INTRO_CHARS) : null,
        sections: doc.outline.map((s) => ({ anchor: s.anchor, title: s.title, level: s.level, tokens: s.tokens })),
      };
    },

    /**
     * search_docs — BM25-ranked keyword search over sections, scored as ONE corpus
     * across the visible docs (shared IDF, so scores compare across documents).
     * CJK-aware, code-aware (part numbers / grades match whole); a `"quoted"` query
     * switches to exact-substring. One hit per section, with its best line as the
     * snippet (table rows carry their header), its page, and a ready-made citation.
     */
    async search(
      userId: string,
      query: string,
      document?: string,
      allowedIds?: readonly string[],
    ): Promise<SearchDocsOutput> {
      let docs: {
        header: Pick<KnowledgeDocument, "id" | "title" | "scope" | "docNumber" | "revision">;
        index: DocSearchIndex;
      }[];
      if (document) {
        const doc = await findVisibleDoc(userId, document, allowedIds);
        docs = doc ? [{ header: doc, index: buildDocSearchIndex(doc) }] : [];
      } else {
        const all = await repo.listVisibleReadyHeaders(userId);
        docs = await loadSearchIndexes(allowedIds ? all.filter((d) => allowedIds.includes(d.id)) : all);
      }

      // One past the cap, so `truncated` can tell whether more hits exist.
      const ranked = rankIndexedSections(
        docs.map((d) => d.index),
        query,
        SEARCH_PER_DOC_CAP,
        SEARCH_HIT_CAP + 1,
      );
      const hits: SearchDocsHit[] = ranked.slice(0, SEARCH_HIT_CAP).map((h) => {
        const doc = docs[h.docIndex].header;
        const section = h.anchor === "all" ? null : h.anchor;
        return {
          document: doc.title,
          documentId: doc.id,
          scope: doc.scope,
          docNumber: doc.docNumber,
          revision: doc.revision,
          sectionAnchor: h.anchor,
          sectionTitle: h.title || doc.title,
          line: h.line + 1, // 1-based for display
          text: h.snippet,
          page: h.page,
          citation: citationFor(doc, section, h.page),
        };
      });
      return { hits, truncated: ranked.length > SEARCH_HIT_CAP };
    },

    /** read_section — one bounded unit (section / subsection / one page of a long section). */
    async readSection(
      userId: string,
      document: string,
      section: string,
      cursor?: number,
      allowedIds?: readonly string[],
    ): Promise<ReadSectionOutput> {
      const doc = await findVisibleDoc(userId, document, allowedIds);
      if (!doc) throw AppError.notFound(`No knowledge document with the id, title or number "${document}"`);
      const lines = doc.markdown.split("\n");
      const resolved = resolveSection(doc.outline, section, lines.length);
      if (!resolved) {
        throw AppError.notFound(`Section "${section}" not found in "${document}" — call read_doc to list its sections`);
      }
      const from = cursor != null && cursor > resolved.start ? cursor : resolved.start;
      const { content, nextCursor } = pageLines(lines, from, resolved.contentEnd);
      const page = pageAtLine(lines, from);
      return {
        document: doc.title,
        documentId: doc.id,
        docNumber: doc.docNumber,
        revision: doc.revision,
        sectionTitle: resolved.title,
        page,
        citation: citationFor(doc, resolved.anchor, page),
        content,
        cursor: nextCursor,
        subsections: resolved.subsections.length ? resolved.subsections : undefined,
      };
    },
  };
}

/**
 * Task-scope a knowledge service to the documents the user attached to a task.
 * The navigation methods are re-bound with the allowed ids; the management
 * methods pass through unchanged. Injected in place of the base service so
 * scoping rides the instance — it reaches the knowledge subagent's tools without
 * threading ids through every config / deps layer.
 *
 * An attachment names a controlled DOCUMENT, not one revision of it: each
 * attached id is widened (once, lazily) to every revision sharing its document
 * number. Otherwise publishing a new revision would silently empty the task's
 * knowledge — the attached revision is superseded (invisible) and its successor
 * was never attached. Visibility rules still apply, so only the current revision
 * is ever read.
 */
export function createScopedKnowledgeService(base: KnowledgeService, attachedIds: readonly string[]): KnowledgeService {
  let widened: Promise<string[]> | null = null;
  const allowedIds = (): Promise<string[]> =>
    (widened ??= Promise.all(
      attachedIds.map((id) =>
        base.listRevisions(id).then(
          (revisions) => revisions.map((r) => r.id),
          () => [id], // deleted since attaching — keep the id; visibility drops it anyway
        ),
      ),
    ).then((groups) => [...new Set(groups.flat())]));

  return {
    ...base,
    listForAgent: async (userId) => base.listForAgent(userId, await allowedIds()),
    search: async (userId, query, document) => base.search(userId, query, document, await allowedIds()),
    readDoc: async (userId, title) => base.readDoc(userId, title, await allowedIds()),
    readSection: async (userId, document, section, cursor) =>
      base.readSection(userId, document, section, cursor, await allowedIds()),
  };
}
