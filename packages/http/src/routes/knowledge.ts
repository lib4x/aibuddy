import { Hono } from "hono";

import {
  err,
  importKnowledgeDocumentSchema,
  knowledgeListQuerySchema,
  knowledgeSearchQuerySchema,
  ok,
  reingestKnowledgeDocumentSchema,
  reviewKnowledgeDocumentSchema,
} from "@aibuddy/common";
import type { KnowledgeDocument, KnowledgeScope } from "@aibuddy/common";
import { AppError } from "@aibuddy/core";
import { extractText, type KnowledgeService } from "@aibuddy/knowledge";

import type { H } from "../h";
import type { RequireAuth } from "../require-auth";
import type { AppEnv, GetUserRoles } from "../types";

export interface KnowledgeRouteDeps {
  h: H;
  requireAuth: RequireAuth;
  service: KnowledgeService;
  getUserRoles: GetUserRoles;
}

/**
 * Knowledge base — clean-Markdown import, review, and agentic search. Shared by
 * server (PG) and desktop (SQLite); the route is storage-agnostic. Authorization
 * lives here (not in the service) because it blends role lookup with per-doc
 * ownership: `system` scope is admin-only, `personal` is owner-or-admin, and only
 * `ready` docs reach the agent. v1 is Markdown-only, so normalization runs inline
 * during import (no job queue).
 */
export function createKnowledgeRoute({ h, requireAuth, service, getUserRoles }: KnowledgeRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const isAdmin = async (userId: string): Promise<boolean> => (await getUserRoles(userId)).includes("admin");

  /** System-scope documents are workspace-shared — only admins may create them. */
  async function assertCanWriteScope(userId: string, scope: KnowledgeScope): Promise<void> {
    if (scope === "system" && !(await isAdmin(userId))) {
      throw AppError.forbidden("Only admins manage the system knowledge base");
    }
  }

  /** Modify (reingest / delete): the owner of a personal doc, or any admin. */
  async function assertCanModify(userId: string, doc: KnowledgeDocument): Promise<void> {
    if (doc.scope === "personal" && doc.ownerId === userId) return;
    if (await isAdmin(userId)) return;
    throw AppError.notFound("Knowledge document not found");
  }

  /** Read: `system` docs are shared, a `personal` doc for its owner, and any doc for an admin. */
  async function assertCanRead(userId: string, doc: KnowledgeDocument): Promise<void> {
    if (doc.scope === "system" || doc.ownerId === userId) return;
    if (await isAdmin(userId)) return;
    throw AppError.notFound("Knowledge document not found");
  }

  const ownerFor = (scope: KnowledgeScope, userId: string): string | null => (scope === "system" ? null : userId);

  // POST /api/knowledge/documents — import a document (text body) + normalize.
  app.post(
    "/documents",
    h(
      { auth: true, body: importKnowledgeDocumentSchema, status: 201 },
      async ({ user, body }): Promise<KnowledgeDocument> => {
        await assertCanWriteScope(user.id, body.scope);
        const { text, ...input } = body;
        return service.importDocument({ ...input, text }, ownerFor(body.scope, user.id));
      },
    ),
  );

  // POST /api/knowledge/documents/upload — Markdown / text file upload. Decodes
  // text server-side, then reuses the import path. Raw Hono (h() can't read
  // formData); a non-text file throws AppError → globalErrorHandler → 422.
  app.post("/documents/upload", requireAuth, async (c) => {
    const user = c.get("user");
    const form = await c.req.formData();
    const file = form.get("file");
    const title = form.get("title");
    const scope: KnowledgeScope = form.get("scope") === "system" ? "system" : "personal";
    if (!(file instanceof File)) {
      return c.json(err("VALIDATION", "No file provided"), 422);
    }
    await assertCanWriteScope(user.id, scope);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = await extractText(bytes, file.type, file.name);
    const doc = await service.importDocument(
      { scope, title: (typeof title === "string" && title.trim()) || file.name, source: file.name, text },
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
          ? service.listDocuments({ scope: "system" })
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
    h(
      { auth: true, query: knowledgeSearchQuerySchema },
      async ({ user, query }) => service.search(user.id, query.q, query.document),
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
    h(
      { auth: true, body: reingestKnowledgeDocumentSchema },
      async ({ user, params, body }): Promise<KnowledgeDocument> => {
        const doc = await service.getDocument(params.id);
        await assertCanModify(user.id, doc);
        return service.reingest(params.id, body.text);
      },
    ),
  );

  // PATCH /api/knowledge/documents/:id/review — the human quality gate, admin-only.
  app.patch(
    "/documents/:id/review",
    h({ auth: ["admin"], body: reviewKnowledgeDocumentSchema }, async ({ params, body }): Promise<KnowledgeDocument> => {
      await service.getDocument(params.id); // 404 if missing
      return service.review(params.id, body);
    }),
  );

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
