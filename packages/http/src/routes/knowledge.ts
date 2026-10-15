import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import {
  ADMIN_RESOURCE_BINDINGS,
  err,
  importKnowledgeDocumentSchema,
  isPreviewableOriginalType,
  knowledgeDocumentMetaSchema,
  knowledgeListQuerySchema,
  knowledgeSearchQuerySchema,
  ok,
  originalMediaTypeFor,
  permissionMatches,
  reingestKnowledgeDocumentSchema,
  reviewKnowledgeDocumentSchema,
} from "@aibuddy/common";
import type {
  KnowledgeDocument,
  KnowledgeDocumentStatus,
  KnowledgeScope,
  PublishKnowledgeDocumentResult,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/core";
import { KNOWLEDGE_MAX_UPLOAD_BYTES, type KnowledgeService } from "@aibuddy/knowledge";

import type { H } from "../h";
import type { RequireAuth } from "../require-auth";
import type { AppEnv, GetUserRoles } from "../types";

/**
 * Request-body caps, enforced while the body streams in — before `formData()` /
 * `json()` buffer it. Without them one authenticated request can exhaust the
 * process's memory. The upload cap sits just above the largest original accepted.
 */
const UPLOAD_BODY_LIMIT = KNOWLEDGE_MAX_UPLOAD_BYTES + 1024 * 1024;
const JSON_BODY_LIMIT = 16 * 1024 * 1024;
const limitBody = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => c.json(err("PAYLOAD_TOO_LARGE", "The request body is too large"), 413) });

/**
 * The system documents a non-admin may open: what is live, plus superseded revisions
 * (so a citation in an older answer still resolves). Drafts — pending, rejected,
 * failed, converting — stay with the admins reviewing them.
 */
const MEMBER_VISIBLE_SYSTEM_STATUSES: ReadonlySet<KnowledgeDocumentStatus> = new Set(["ready", "superseded"]);

export interface KnowledgeRouteDeps {
  h: H;
  requireAuth: RequireAuth;
  service: KnowledgeService;
  getUserRoles: GetUserRoles;
  getUserPermissions?: GetUserRoles;
}

/**
 * Knowledge base — clean-Markdown import, review, and agentic search. Shared by
 * server (PG) and desktop (SQLite); the route is storage-agnostic. Authorization
 * lives here (not in the service) because it blends role lookup with per-doc
 * ownership: `system` scope is admin-only, `personal` is owner-or-admin, and only
 * `ready` docs reach the agent. Text uploads normalize inline; binary originals
 * (PDF / scans / Office) are queued for conversion when the host configured it.
 */
export function createKnowledgeRoute({
  h,
  requireAuth,
  service,
  getUserRoles,
  getUserPermissions,
}: KnowledgeRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const isAdmin = async (userId: string): Promise<boolean> => (await getUserRoles(userId)).includes("admin");
  const canManageSystem = async (userId: string): Promise<boolean> =>
    getUserPermissions
      ? permissionMatches(await getUserPermissions(userId), ADMIN_RESOURCE_BINDINGS.knowledge.permission)
      : (await getUserRoles(userId)).includes("admin");

  /** System-scope documents are workspace-shared — only admins may create them. */
  async function assertCanWriteScope(userId: string, scope: KnowledgeScope): Promise<void> {
    if (scope === "system" && !(await canManageSystem(userId))) {
      throw AppError.forbidden("Only admins manage the system knowledge base");
    }
  }

  /** Modify (reingest / delete): the owner of a personal doc, or any admin. */
  async function assertCanModify(userId: string, doc: KnowledgeDocument): Promise<void> {
    if (doc.scope === "personal" && doc.ownerId === userId) return;
    if ((await isAdmin(userId)) || (doc.scope === "system" && (await canManageSystem(userId)))) return;
    throw AppError.notFound("Knowledge document not found");
  }

  /**
   * Read: a `personal` doc for its owner; a `system` doc once published (see
   * MEMBER_VISIBLE_SYSTEM_STATUSES); any doc for an admin.
   */
  async function assertCanRead(userId: string, doc: KnowledgeDocument): Promise<void> {
    if (doc.scope === "personal" && doc.ownerId === userId) return;
    if (doc.scope === "system" && MEMBER_VISIBLE_SYSTEM_STATUSES.has(doc.status)) return;
    if ((await isAdmin(userId)) || (doc.scope === "system" && (await canManageSystem(userId)))) return;
    throw AppError.notFound("Knowledge document not found");
  }

  /**
   * Review / publish: the owner of a personal doc (their own knowledge, their call),
   * or an admin. A system doc is admin-only — the shared base's quality gate.
   */
  async function assertCanPublish(userId: string, doc: KnowledgeDocument): Promise<void> {
    if (doc.scope === "personal" && doc.ownerId === userId) return;
    if ((await isAdmin(userId)) || (doc.scope === "system" && (await canManageSystem(userId)))) return;
    await assertCanRead(userId, doc); // 404 for what the caller can't even see
    throw AppError.forbidden("Only admins review the system knowledge base");
  }

  const ownerFor = (scope: KnowledgeScope, userId: string): string | null => (scope === "system" ? null : userId);

  // POST /api/knowledge/documents — import a document (text body) + normalize.
  app.post(
    "/documents",
    limitBody(JSON_BODY_LIMIT),
    h(
      { auth: true, body: importKnowledgeDocumentSchema, status: 201 },
      async ({ user, body }): Promise<KnowledgeDocument> => {
        await assertCanWriteScope(user.id, body.scope);
        const { text, ...input } = body;
        return service.importDocument({ ...input, text }, ownerFor(body.scope, user.id));
      },
    ),
  );

  // POST /api/knowledge/documents/upload — file upload. Markdown / text ingests
  // inline (→ pending); a PDF / scan / Office original is stored + queued for
  // conversion (→ converting). Optional form fields: title, scope, docNumber,
  // revision, category. Raw Hono (h() can't read formData); validation failures
  // throw AppError → globalErrorHandler → 422.
  app.post("/documents/upload", requireAuth, limitBody(UPLOAD_BODY_LIMIT), async (c) => {
    const user = c.get("user");
    const form = await c.req.formData();
    const file = form.get("file");
    const field = (name: string): string | undefined => {
      const v = form.get(name);
      return typeof v === "string" ? v : undefined;
    };
    const scope: KnowledgeScope = field("scope") === "system" ? "system" : "personal";
    if (!(file instanceof File)) {
      return c.json(err("VALIDATION", "No file provided"), 422);
    }
    const meta = knowledgeDocumentMetaSchema.safeParse({
      docNumber: field("docNumber"),
      revision: field("revision"),
      effectiveDate: field("effectiveDate") || undefined,
      category: field("category"),
    });
    if (!meta.success) {
      return c.json(err("VALIDATION", meta.error.issues[0]?.message ?? "Invalid document metadata"), 422);
    }
    await assertCanWriteScope(user.id, scope);
    const doc = await service.importFile(
      {
        scope,
        title: field("title"),
        filename: file.name,
        // Only routes text vs binary; the stored original's type is derived from the filename.
        mediaType: file.type || null,
        bytes: new Uint8Array(await file.arrayBuffer()),
        meta: meta.data,
      },
      ownerFor(scope, user.id),
    );
    return c.json(ok(doc), 201);
  });

  // GET /api/knowledge/documents?scope= — the library. `system` (workspace-shared,
  // visible to all) or the caller's own `personal` docs (default).
  app.get(
    "/documents",
    h(
      { auth: true, query: knowledgeListQuerySchema },
      async ({ user, query }): Promise<KnowledgeDocument[]> =>
        query.scope === "system"
          ? service.listDocuments({ scope: "system", ...((await canManageSystem(user.id)) ? {} : { status: "ready" }) })
          : service.listDocuments({ scope: "personal", ownerId: user.id }),
    ),
  );

  // GET /api/knowledge/admin/documents — every document, all owners + scopes.
  app.get(
    "/admin/documents",
    h({ auth: ["admin"] }, async (): Promise<KnowledgeDocument[]> => service.listDocuments({})),
  );

  // GET /api/knowledge/search?q=&document= — "test retrieval": grep the caller's
  // visible ready docs exactly as the agent's search_docs would.
  app.get(
    "/search",
    h({ auth: true, query: knowledgeSearchQuerySchema }, async ({ user, query }) =>
      service.search(user.id, query.q, query.document),
    ),
  );

  // GET /api/knowledge/documents/:id — one document (Markdown + outline + quality).
  app.get(
    "/documents/:id",
    h({ auth: true }, async ({ user, params }): Promise<KnowledgeDocument> => {
      const doc = await service.getDocument(params.id);
      await assertCanRead(user.id, doc);
      return doc;
    }),
  );

  // POST /api/knowledge/documents/:id/reingest — re-normalize with fresh text.
  app.post(
    "/documents/:id/reingest",
    limitBody(JSON_BODY_LIMIT),
    h(
      { auth: true, body: reingestKnowledgeDocumentSchema },
      async ({ user, params, body }): Promise<KnowledgeDocument> => {
        const doc = await service.getDocument(params.id);
        await assertCanModify(user.id, doc);
        return service.reingest(params.id, body.text);
      },
    ),
  );

  // PATCH /api/knowledge/documents/:id/review — the human quality gate: an admin for
  // system docs, the owner for their personal ones.
  app.patch(
    "/documents/:id/review",
    limitBody(JSON_BODY_LIMIT),
    h(
      { auth: true, body: reviewKnowledgeDocumentSchema },
      async ({ user, params, body }): Promise<KnowledgeDocument> => {
        await assertCanPublish(user.id, await service.getDocument(params.id));
        return service.review(params.id, body);
      },
    ),
  );

  // POST /api/knowledge/documents/:id/publish — publish (→ ready), superseding the
  // previous revision of the same docNumber. Same gate as review.
  app.post(
    "/documents/:id/publish",
    h({ auth: true }, async ({ user, params }): Promise<PublishKnowledgeDocumentResult> => {
      await assertCanPublish(user.id, await service.getDocument(params.id));
      return service.publish(params.id);
    }),
  );

  // POST /api/knowledge/documents/:id/convert — retry a failed conversion.
  app.post(
    "/documents/:id/convert",
    h({ auth: true }, async ({ user, params }): Promise<KnowledgeDocument> => {
      const doc = await service.getDocument(params.id);
      await assertCanModify(user.id, doc);
      return service.retryConversion(params.id);
    }),
  );

  // GET /api/knowledge/documents/:id/revisions — every revision sharing this doc's number.
  app.get(
    "/documents/:id/revisions",
    h({ auth: true }, async ({ user, params }): Promise<KnowledgeDocument[]> => {
      const doc = await service.getDocument(params.id);
      await assertCanRead(user.id, doc);
      const revisions = await service.listRevisions(params.id);
      if (doc.scope === "personal" || (await canManageSystem(user.id))) return revisions;
      return revisions.filter((r) => MEMBER_VISIBLE_SYSTEM_STATUSES.has(r.status));
    }),
  );

  // GET /api/knowledge/documents/:id/original — the uploaded original, auth-gated
  // (the review pane + citation viewer render it). Raw Hono: a binary body, not JSON.
  app.get("/documents/:id/original", requireAuth, async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const doc = await service.getDocument(id);
    await assertCanRead(user.id, doc);
    const { file, bytes } = await service.readOriginal(id);
    // Re-derive the type from the filename rather than trusting the stored one (rows
    // written before the upload path derived it may carry a client-declared type).
    // Only PDFs / images render inline; anything else downloads.
    const type = originalMediaTypeFor(file.filename);
    const disposition = isPreviewableOriginalType(type) ? "inline" : "attachment";
    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": type,
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=300",
    });
  });

  // DELETE /api/knowledge/documents/:id — delete a document.
  app.delete(
    "/documents/:id",
    h({ auth: true }, async ({ user, params }): Promise<{ id: string }> => {
      const doc = await service.getDocument(params.id);
      await assertCanModify(user.id, doc);
      await service.remove(params.id);
      return { id: params.id };
    }),
  );

  return app;
}
