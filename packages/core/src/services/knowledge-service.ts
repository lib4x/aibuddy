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
 * Ingestion runs inline during import/reingest — for standard Markdown it's just
 * parse-outline + an optional summary, cheap enough to need no job queue or worker.
 * `summarizer` (optional) generates the 1–2 line KB-map summary at ingest; absent
 * → the reviewer writes it by hand.
 */

import type {
  ImportKnowledgeDocumentInput,
  KnowledgeDocInfo,
  KnowledgeDocument,
  KnowledgeDocumentStatus,
} from "@aibuddy/common";
import type {
  ReadDocOutput,
  ReadSectionOutput,
  SearchDocsHit,
  SearchDocsOutput,
} from "@aibuddy/common/tools/knowledge.tool";

import { AppError } from "../app-error";
import { getLogger } from "../logger";
import type { KnowledgeListFilter, KnowledgeRepository } from "../repositories/knowledge-repository";
import { pageLines, parseOutline, resolveSection, searchSections } from "./knowledge-outline";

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
/** read_doc intro (text before the first heading) is clipped to this. */
const INTRO_CHARS = 600;

/**
 * Summary generator port. Wired at the composition root to a cheap model via
 * `aiGenerateText`; kept as a port so the service carries no model knowledge and
 * stays unit-testable. Absent → summaries are authored during human review.
 */
export interface KnowledgeSummarizer {
  summarize(input: { title: string; markdown: string }): Promise<string>;
}

export interface KnowledgeServiceDeps {
  summarizer?: KnowledgeSummarizer;
}

function toDocInfo(doc: KnowledgeDocument): KnowledgeDocInfo {
  return {
    id: doc.id,
    scope: doc.scope,
    title: doc.title,
    summary: doc.summary,
    sectionCount: doc.outline.length,
    status: doc.status,
  };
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
  /** Re-run normalization with fresh text — back to `pending`, regenerates the summary. */
  reingest(id: string, text: string): Promise<KnowledgeDocument>;
  /** Reviewer edits normalized Markdown / summary / status; re-parses outline when markdown changes. */
  review(
    id: string,
    patch: { markdown?: string; summary?: string; status?: KnowledgeDocumentStatus },
  ): Promise<KnowledgeDocument>;
  listDocuments(filter: KnowledgeListFilter): Promise<KnowledgeDocument[]>;
  getDocument(id: string): Promise<KnowledgeDocument>;
  remove(id: string): Promise<void>;

  // ── Navigation (agent tools) ──
  /** KB map of visible ready docs, optionally narrowed to `allowedIds`. */
  listForAgent(userId: string, allowedIds?: readonly string[]): Promise<KnowledgeDocInfo[]>;
  /** read_doc — open a visible document's outline (summary + sections). */
  readDoc(userId: string, title: string, allowedIds?: readonly string[]): Promise<ReadDocOutput>;
  /** search_docs — ranked keyword search over sections across visible docs. */
  search(
    userId: string,
    query: string,
    document?: string,
    allowedIds?: readonly string[],
  ): Promise<SearchDocsOutput>;
  /** read_section — one bounded unit (section / subsection / one page of a long section). */
  readSection(
    userId: string,
    document: string,
    section: string,
    cursor?: number,
    allowedIds?: readonly string[],
  ): Promise<ReadSectionOutput>;
}

export function createKnowledgeService(
  repo: KnowledgeRepository,
  deps: KnowledgeServiceDeps = {},
): KnowledgeService {
  const { summarizer } = deps;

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

  return {
    // ── Management (routes) ──────────────────────────────────────────────

    /** Create the record, ingest inline, and return it populated. */
    async importDocument(input: ImportKnowledgeDocumentInput, ownerId: string | null): Promise<KnowledgeDocument> {
      // Guard before insert so an empty upload can't create a doc stuck at
      // pending + empty markdown (the upload route bypasses schema validation).
      if (!input.text.trim()) {
        throw AppError.validation("The document is empty — nothing to import.");
      }
      if (input.scope === "system" && ownerId !== null) {
        throw AppError.validation("System documents have no owner");
      }
      if (input.scope === "personal" && ownerId === null) {
        throw AppError.validation("Personal documents require an owner");
      }
      const document = await repo.insertDocument({
        scope: input.scope,
        ownerId,
        title: input.title,
        source: input.source ?? null,
      });
      await ingestDocument(document.id, input.text);
      return (await repo.getDocument(document.id)) ?? document;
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
    async review(
      id: string,
      patch: { markdown?: string; summary?: string; status?: KnowledgeDocumentStatus },
    ): Promise<KnowledgeDocument> {
      await getById(id);
      const outline = patch.markdown !== undefined ? parseOutline(patch.markdown) : undefined;
      return repo.updateDocument(id, {
        markdown: patch.markdown,
        outline,
        summary: patch.summary,
        status: patch.status,
      });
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
      const docs = await repo.listVisibleReady(userId);
      const scoped = allowedIds ? docs.filter((d) => allowedIds.includes(d.id)) : docs;
      return scoped.map(toDocInfo);
    },

    /** read_doc — open a visible document's outline (summary + sections). */
    async readDoc(userId: string, title: string, allowedIds?: readonly string[]): Promise<ReadDocOutput> {
      const doc = await repo.findVisibleReadyByTitle(userId, title);
      if (!doc || (allowedIds && !allowedIds.includes(doc.id)))
        throw AppError.notFound(`No knowledge document titled "${title}"`);
      const lines = doc.markdown.split("\n");
      const firstHeading = doc.outline[0]?.lineStart ?? lines.length;
      const introRaw = lines.slice(0, firstHeading).join("\n").trim();
      return {
        title: doc.title,
        scope: doc.scope,
        summary: doc.summary,
        intro: introRaw ? clip(introRaw, INTRO_CHARS) : null,
        sections: doc.outline.map((s) => ({ anchor: s.anchor, title: s.title, level: s.level, tokens: s.tokens })),
      };
    },

    /**
     * search_docs — ranked keyword search over sections. Each visible doc's
     * sections are scored by weighted term coverage (CJK-aware; a `"quoted"`
     * query switches to exact-substring), then merged and ranked across all docs.
     * One hit per section (its best-matching line as the snippet) — no more flood
     * of raw line matches from a single section.
     */
    async search(
      userId: string,
      query: string,
      document?: string,
      allowedIds?: readonly string[],
    ): Promise<SearchDocsOutput> {
      let docs: KnowledgeDocument[];
      if (document) {
        const doc = await repo.findVisibleReadyByTitle(userId, document);
        docs = doc && (!allowedIds || allowedIds.includes(doc.id)) ? [doc] : [];
      } else {
        const all = await repo.listVisibleReady(userId);
        docs = allowedIds ? all.filter((d) => allowedIds.includes(d.id)) : all;
      }

      const scored = docs.flatMap((doc) =>
        searchSections(doc.markdown, doc.outline, query, SEARCH_PER_DOC_CAP).map((h) => ({
          document: doc.title,
          documentId: doc.id,
          scope: doc.scope,
          sectionAnchor: h.anchor,
          sectionTitle: h.title || doc.title,
          line: h.line + 1, // 1-based for display
          text: h.snippet,
          score: h.score,
        })),
      );
      scored.sort((a, b) => b.score - a.score);

      const truncated = scored.length > SEARCH_HIT_CAP;
      // `score` is an internal ranking signal — strip it from the tool-facing shape.
      const hits: SearchDocsHit[] = scored.slice(0, SEARCH_HIT_CAP).map(({ score: _score, ...hit }) => hit);
      return { hits, truncated };
    },

    /** read_section — one bounded unit (section / subsection / one page of a long section). */
    async readSection(
      userId: string,
      document: string,
      section: string,
      cursor?: number,
      allowedIds?: readonly string[],
    ): Promise<ReadSectionOutput> {
      const doc = await repo.findVisibleReadyByTitle(userId, document);
      if (!doc || (allowedIds && !allowedIds.includes(doc.id)))
        throw AppError.notFound(`No knowledge document titled "${document}"`);
      const lines = doc.markdown.split("\n");
      const resolved = resolveSection(doc.outline, section, lines.length);
      if (!resolved) {
        throw AppError.notFound(`Section "${section}" not found in "${document}" — call read_doc to list its sections`);
      }
      const from = cursor != null && cursor > resolved.start ? cursor : resolved.start;
      const { content, nextCursor } = pageLines(lines, from, resolved.contentEnd);
      return {
        document: doc.title,
        sectionTitle: resolved.title,
        content,
        cursor: nextCursor,
        subsections: resolved.subsections.length ? resolved.subsections : undefined,
      };
    },
  };
}

/**
 * Task-scope a knowledge service to the set of documents the user attached to a
 * task. The four agent-navigation methods are re-bound with `allowedIds`; the
 * management methods pass through unchanged. Injected in place of the base
 * service so scoping rides the instance — it reaches the knowledge subagent's
 * tools without threading ids through every config / deps layer.
 */
export function createScopedKnowledgeService(base: KnowledgeService, allowedIds: readonly string[]): KnowledgeService {
  return {
    ...base,
    listForAgent: (userId) => base.listForAgent(userId, allowedIds),
    search: (userId, query, document) => base.search(userId, query, document, allowedIds),
    readDoc: (userId, title) => base.readDoc(userId, title, allowedIds),
    readSection: (userId, document, section, cursor) => base.readSection(userId, document, section, cursor, allowedIds),
  };
}
