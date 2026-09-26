/**
 * Service lifecycle — the binary conversion pipeline (upload → converting → pending
 * / failed → retry) and controlled-document publishing (one current revision per
 * docNumber). Runs against an in-memory repository + fake converter / file store;
 * the queue is captured so each test drives `runConversion` explicitly, the way
 * the worker would.
 */

import { beforeEach, describe, expect, it } from "vitest";

import type { KnowledgeDocument } from "@aibuddy/common";

import type { ConvertedDocument, DocumentConverter } from "../document-converter";
import type { KnowledgeDocumentHeader, KnowledgeRepository } from "../knowledge-repository";
import { createKnowledgeService, createScopedKnowledgeService, type KnowledgeService } from "../knowledge-service";

const toHeader = ({ markdown: _markdown, outline, ...rest }: KnowledgeDocument): KnowledgeDocumentHeader => ({
  ...rest,
  sectionCount: outline.length,
});

function createMemoryRepo(): KnowledgeRepository {
  const rows = new Map<string, KnowledgeDocument>();
  let seq = 0;
  const sameKey = (a: KnowledgeDocument, b: KnowledgeDocument) =>
    a.scope === b.scope && a.ownerId === b.ownerId && a.docNumber !== null && a.docNumber === b.docNumber;

  const visibleReady = (userId: string) =>
    [...rows.values()].filter((d) => d.status === "ready" && (d.scope === "system" || d.ownerId === userId));

  return {
    async insertDocument(data) {
      seq += 1;
      const doc: KnowledgeDocument = {
        id: `d${seq}`,
        scope: data.scope,
        ownerId: data.ownerId,
        title: data.title,
        source: data.source,
        summary: null,
        markdown: "",
        outline: [],
        status: data.status ?? "pending",
        docNumber: data.docNumber ?? null,
        revision: data.revision ?? null,
        effectiveDate: data.effectiveDate ?? null,
        category: data.category ?? null,
        originalFile: null,
        conversion: null,
        createdAt: seq,
        updatedAt: seq,
      };
      rows.set(doc.id, doc);
      return doc;
    },
    async getDocument(id) {
      return rows.get(id) ?? null;
    },
    async updateDocument(id, patch) {
      const cur = rows.get(id);
      if (!cur) throw new Error(`missing ${id}`);
      const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      seq += 1; // a write moves updatedAt — the search-index cache keys on it
      const next = { ...cur, ...defined, updatedAt: seq } as KnowledgeDocument;
      rows.set(id, next);
      return next;
    },
    async deleteDocument(id) {
      rows.delete(id);
    },
    async listDocuments() {
      return [...rows.values()];
    },
    async listDocumentsByIds(ids) {
      return ids.flatMap((id) => rows.get(id) ?? []);
    },
    async listVisibleReadyHeaders(userId) {
      return visibleReady(userId).map(toHeader);
    },
    async listRevisions(key) {
      return [...rows.values()]
        .filter((d) => d.scope === key.scope && d.ownerId === key.ownerId && d.docNumber === key.docNumber)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async publishDocument(id) {
      const doc = rows.get(id)!;
      const supersededIds: string[] = [];
      for (const other of rows.values()) {
        if (other.id !== id && other.status === "ready" && sameKey(other, doc)) {
          rows.set(other.id, { ...other, status: "superseded" });
          supersededIds.push(other.id);
        }
      }
      const published = { ...doc, status: "ready" as const };
      rows.set(id, published);
      return { document: published, supersededIds };
    },
  };
}

const SCAN_PAGES: ConvertedDocument = {
  engine: "fake-ocr",
  pages: [
    { page: 2, markdown: "## 3.2 炉温测试\n每班开线前测试一次。", confidence: 0.71 },
    { page: 1, markdown: "# SMT 回流焊作业指导书\n## 3.1 温度曲线\n峰值 235–245 ℃。", confidence: 0.96 },
  ],
};

describe("knowledge service — conversion + publishing", () => {
  let repo: KnowledgeRepository;
  let queued: string[];
  let files: Map<string, Buffer>;
  let convertResult: ConvertedDocument | Error;
  let service: KnowledgeService;

  beforeEach(() => {
    repo = createMemoryRepo();
    queued = [];
    files = new Map();
    convertResult = SCAN_PAGES;
    const converter: DocumentConverter = {
      accepts: (filename) => /\.(pdf|png|jpe?g)$/i.test(filename),
      async convert() {
        if (convertResult instanceof Error) throw convertResult;
        return convertResult;
      },
    };
    service = createKnowledgeService(repo, {
      conversion: {
        converter,
        files: {
          async store(buffer, filename, options) {
            const path = `${options?.prefix}/${filename}`;
            files.set(path, buffer);
            return { path };
          },
          async read(path) {
            return files.get(path) ?? null;
          },
        },
        queue: { enqueue: (id) => queued.push(id) },
      },
    });
  });

  const upload = (filename = "WI-SMT-003.pdf", meta = {}) =>
    service.importFile(
      { scope: "system", filename, mediaType: "application/pdf", bytes: new Uint8Array([1, 2, 3]), meta },
      null,
    );

  it("stores the original, starts converting, and queues the job", async () => {
    const doc = await upload();
    expect(doc.status).toBe("converting");
    expect(doc.title).toBe("WI-SMT-003");
    expect(doc.originalFile).toMatchObject({ filename: "WI-SMT-003.pdf", mediaType: "application/pdf", size: 3 });
    expect(files.has(doc.originalFile!.path)).toBe(true);
    expect(queued).toEqual([doc.id]);
  });

  it("converts to page-anchored Markdown in page order and holds it for review", async () => {
    const doc = await upload();
    await service.runConversion(doc.id);
    const converted = await service.getDocument(doc.id);

    expect(converted.status).toBe("pending");
    expect(converted.markdown.indexOf("<!-- page:1 -->")).toBeLessThan(converted.markdown.indexOf("<!-- page:2 -->"));
    expect(converted.outline.map((s) => s.title)).toEqual(["SMT 回流焊作业指导书", "3.1 温度曲线", "3.2 炉温测试"]);
    expect(converted.conversion).toMatchObject({ engine: "fake-ocr", pageCount: 2, error: null });
    expect(converted.conversion!.pages).toEqual([
      { page: 1, confidence: 0.96 },
      { page: 2, confidence: 0.71 },
    ]);
  });

  it("is idempotent against job redelivery", async () => {
    const doc = await upload();
    await service.runConversion(doc.id);
    convertResult = new Error("should not run again");
    await service.runConversion(doc.id);
    expect((await service.getDocument(doc.id)).status).toBe("pending");
  });

  it("marks a failed conversion with its reason, and retry re-queues it", async () => {
    convertResult = new Error("page 4 is unreadable");
    const doc = await upload();
    await service.runConversion(doc.id);
    const failed = await service.getDocument(doc.id);
    expect(failed.status).toBe("failed");
    expect(failed.conversion!.error).toBe("page 4 is unreadable");

    convertResult = SCAN_PAGES;
    const retried = await service.retryConversion(doc.id);
    expect(retried.status).toBe("converting");
    expect(retried.conversion!.error).toBeNull();
    expect(queued).toEqual([doc.id, doc.id]);
    await service.runConversion(doc.id);
    expect((await service.getDocument(doc.id)).status).toBe("pending");
  });

  it("treats a conversion with no recognized text as a failure", async () => {
    convertResult = { engine: "fake-ocr", pages: [{ page: 1, markdown: "  ", confidence: 0.2 }] };
    const doc = await upload();
    await service.runConversion(doc.id);
    expect((await service.getDocument(doc.id)).status).toBe("failed");
  });

  it("keeps text uploads on the inline path", async () => {
    const doc = await service.importFile(
      {
        scope: "system",
        filename: "handbook.md",
        mediaType: "text/markdown",
        bytes: new TextEncoder().encode("# 员工手册\n## 1 入职"),
      },
      null,
    );
    expect(doc.status).toBe("pending");
    expect(doc.outline).toHaveLength(2);
    expect(queued).toEqual([]);
  });

  it("rejects binaries on a text-only deployment", async () => {
    const textOnly = createKnowledgeService(createMemoryRepo());
    await expect(
      textOnly.importFile(
        { scope: "system", filename: "a.pdf", mediaType: "application/pdf", bytes: new Uint8Array([1]) },
        null,
      ),
    ).rejects.toThrow(/not configured/);
  });

  it("requires revision + effective date to publish a controlled document", async () => {
    const doc = await upload("sop.pdf", { docNumber: "WI-SMT-003", revision: "Rev.C" });
    await service.runConversion(doc.id);
    await expect(service.publish(doc.id)).rejects.toThrow(/effective date/);

    const published = await service.review(doc.id, { effectiveDate: "2026-09-01", status: "ready" });
    expect(published.status).toBe("ready");
  });

  it("publishing a new revision supersedes the current one", async () => {
    const revB = await upload("b.pdf", { docNumber: "WI-SMT-003", revision: "Rev.B", effectiveDate: "2025-11-03" });
    await service.runConversion(revB.id);
    await service.publish(revB.id);

    const revC = await upload("c.pdf", { docNumber: "WI-SMT-003", revision: "Rev.C", effectiveDate: "2026-09-01" });
    await service.runConversion(revC.id);
    // Until Rev.C is published, Rev.B stays the current revision.
    expect((await service.getDocument(revB.id)).status).toBe("ready");

    const { supersededIds } = await service.publish(revC.id);
    expect(supersededIds).toEqual([revB.id]);
    expect((await service.getDocument(revB.id)).status).toBe("superseded");
    expect((await service.listRevisions(revC.id)).map((d) => d.revision)).toEqual(["Rev.C", "Rev.B"]);
    // The agent-visible set carries only the current revision.
    expect((await service.listForAgent("u1")).map((d) => d.id)).toEqual([revC.id]);
  });

  it("refuses to edit a superseded revision", async () => {
    const revB = await upload("b.pdf", { docNumber: "X-1", revision: "B", effectiveDate: "2025-01-01" });
    await service.runConversion(revB.id);
    await service.publish(revB.id);
    const revC = await upload("c.pdf", { docNumber: "X-1", revision: "C", effectiveDate: "2026-01-01" });
    await service.runConversion(revC.id);
    await service.publish(revC.id);

    await expect(service.review(revB.id, { status: "pending" })).rejects.toThrow(/superseded/);
  });

  it("serves the stored original", async () => {
    const doc = await upload();
    const original = await service.readOriginal(doc.id);
    expect(original.file.filename).toBe("WI-SMT-003.pdf");
    expect([...original.bytes]).toEqual([1, 2, 3]);
  });

  it("navigation addresses a controlled doc by number and hands out page-accurate citations", async () => {
    const doc = await upload("sop.pdf", { docNumber: "WI-SMT-003", revision: "Rev.C", effectiveDate: "2026-09-01" });
    await service.runConversion(doc.id);
    await service.publish(doc.id);

    const outline = await service.readDoc("u1", "wi-smt-003");
    expect(outline).toMatchObject({ documentId: doc.id, docNumber: "WI-SMT-003", revision: "Rev.C" });

    const { hits } = await service.search("u1", "炉温测试 开线");
    expect(hits[0]).toMatchObject({ sectionAnchor: "3.2", page: 2, docNumber: "WI-SMT-003" });
    expect(hits[0].citation).toBe(`[WI-SMT-003 Rev.C §3.2 p.2](kb://${doc.id}?section=3.2&page=2)`);

    const section = await service.readSection("u1", "WI-SMT-003", "3.2");
    expect(section.page).toBe(2);
    expect(section.citation).toBe(`[WI-SMT-003 Rev.C §3.2 p.2](kb://${doc.id}?section=3.2&page=2)`);
  });

  it("a task attached to one revision keeps working after a newer revision is published", async () => {
    const revB = await upload("b.pdf", { docNumber: "WI-SMT-003", revision: "Rev.B", effectiveDate: "2025-11-03" });
    await service.runConversion(revB.id);
    await service.publish(revB.id);
    // The task was created while Rev.B was current, so it attached Rev.B's id.
    const scoped = createScopedKnowledgeService(service, [revB.id]);

    const revC = await upload("c.pdf", { docNumber: "WI-SMT-003", revision: "Rev.C", effectiveDate: "2026-09-01" });
    await service.runConversion(revC.id);
    await service.publish(revC.id);

    expect((await scoped.listForAgent("u1")).map((d) => d.id)).toEqual([revC.id]);
    const { hits } = await scoped.search("u1", "炉温测试");
    expect(hits[0].documentId).toBe(revC.id);
  });

  it("search reads a document's body once, then serves it from the index until the document changes", async () => {
    const doc = await upload("sop.pdf", { docNumber: "WI-SMT-003", revision: "Rev.C", effectiveDate: "2026-09-01" });
    await service.runConversion(doc.id);
    await service.publish(doc.id);
    const fetched: string[] = [];
    const listDocumentsByIds = repo.listDocumentsByIds.bind(repo);
    repo.listDocumentsByIds = async (ids) => {
      fetched.push(...ids);
      return listDocumentsByIds(ids);
    };

    expect((await service.search("u1", "炉温测试")).hits[0].sectionAnchor).toBe("3.2");
    await service.search("u1", "温度曲线");
    expect(fetched).toEqual([doc.id]);

    const { markdown } = await service.getDocument(doc.id);
    await service.review(doc.id, { markdown: markdown.replace("每班开线前测试一次", "每班开线前与换线后各测试一次") });
    const { hits } = await service.search("u1", "换线");
    expect(hits[0].text).toContain("换线后");
    expect(fetched).toEqual([doc.id, doc.id]);
  });

  const uploadPersonal = (filename: string, meta = {}, mediaType = "application/pdf") =>
    service.importFile({ scope: "personal", filename, mediaType, bytes: new Uint8Array([1, 2, 3]), meta }, "u1");

  it("publishes a personal document as soon as it converts; a system one waits for review", async () => {
    const mine = await uploadPersonal("notes.pdf");
    await service.runConversion(mine.id);
    expect((await service.getDocument(mine.id)).status).toBe("ready");

    const shared = await upload();
    await service.runConversion(shared.id);
    expect((await service.getDocument(shared.id)).status).toBe("pending");
  });

  it("publishes a personal controlled document without revision paperwork", async () => {
    const mine = await uploadPersonal("sop.pdf", { docNumber: "MY-001" });
    await service.runConversion(mine.id);
    expect((await service.getDocument(mine.id)).status).toBe("ready");
  });

  it("stores the original with a type derived from its name, never the client-declared one", async () => {
    const doc = await uploadPersonal("x.pdf", {}, "image/svg+xml");
    expect(doc.originalFile?.mediaType).toBe("application/pdf");
  });

  it("refuses an original larger than the converter accepts", async () => {
    const small = createKnowledgeService(repo, {
      conversion: {
        converter: { accepts: () => true, maxBytes: () => 2, convert: async () => SCAN_PAGES },
        files: { store: async () => ({ path: "p" }), read: async () => null },
        queue: { enqueue: () => {} },
      },
    });
    await expect(
      small.importFile({ scope: "personal", filename: "big.pdf", mediaType: null, bytes: new Uint8Array(3) }, "u1"),
    ).rejects.toThrow(/limited to/);
  });

  it("addresses a document by id, and refuses an ambiguous title instead of guessing", async () => {
    const shared = await upload("handbook.pdf", { docNumber: "HB-1", revision: "A", effectiveDate: "2026-01-01" });
    await service.runConversion(shared.id);
    await service.publish(shared.id);
    const copy = await uploadPersonal("handbook.pdf", { docNumber: "HB-1" });
    await service.runConversion(copy.id);

    expect((await service.readDoc("u1", shared.id)).documentId).toBe(shared.id);
    expect((await service.readSection("u1", copy.id, "3.2")).documentId).toBe(copy.id);
    await expect(service.readDoc("u1", "handbook")).rejects.toThrow(
      new RegExp(`${shared.id}.*${copy.id}|${copy.id}.*${shared.id}`),
    );
    await expect(service.readDoc("u1", "hb-1")).rejects.toThrow(/matches 2 documents/);

    // A task attached to the shared doc resolves its title / number to that doc alone.
    const scoped = createScopedKnowledgeService(service, [shared.id]);
    expect((await scoped.readDoc("u1", "handbook")).documentId).toBe(shared.id);
    expect((await scoped.readSection("u1", "HB-1", "3.2")).documentId).toBe(shared.id);
    await expect(scoped.readDoc("u1", copy.id)).rejects.toThrow(/No knowledge document/);
  });
});
