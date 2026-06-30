import { Hono } from "hono";

import { err, ok } from "@zapvol/common";
import { createAttachmentService } from "@zapvol/backend";

import { verifyJwt } from "@/lib/auth-jwt";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { uploadStaging } from "@/infra/upload-staging";
import { requireAuth } from "@/middleware/auth";
import { createUploadRepository } from "@/repositories/upload-repository";

const app = new Hono<AppEnv>();
const attachmentService = createAttachmentService(createUploadRepository(db), uploadStaging, createLogger("attachment"));

// POST /api/attachments — stage a task/chat attachment (auth required).
// Bytes go to the per-user staging dir; `seedUploadsIntoSandbox` materializes them
// into the task sandbox at run start so the agent's read_file / shell can reach them.
// h() can't read multipart, so requireAuth middleware + raw c (like /api/upload).
app.post("/", requireAuth, async (c) => {
  const user = c.get("user");
  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!file || !(file instanceof File)) {
    return c.json(err("VALIDATION", "No file provided"), 422);
  }
  const result = await attachmentService.upload(user.id, file);
  return c.json(ok(result), 201);
});

// GET /api/attachments/:id — serve a staged attachment back to the UI.
//
// Auth is bearer-token only (no cookies), so an <img src>/<a download> can't send
// an Authorization header — accept the token via `?token=` as an alternative and
// verify it the same way. Ownership is enforced against the record's userId.
app.get("/:id", async (c) => {
  const headerAuth = c.req.raw.headers.get("authorization");
  const queryToken = c.req.query("token");
  const headers =
    headerAuth || !queryToken ? c.req.raw.headers : new Headers({ authorization: `Bearer ${queryToken}` });
  const user = await verifyJwt(headers);
  if (!user) return c.json(err("UNAUTHORIZED", "Authentication required"), 401);

  const id = c.req.param("id");
  const record = await attachmentService.getById(id).catch(() => null);
  if (!record || record.userId !== user.id) {
    return c.json(err("NOT_FOUND", "File not found"), 404);
  }

  let data: Buffer;
  try {
    data = await uploadStaging.read({ userId: record.userId, uploadId: record.id, filename: record.filename });
  } catch {
    return c.json(err("NOT_FOUND", "File not found"), 404);
  }

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": record.mediaType || "application/octet-stream",
      "Content-Disposition": `inline; filename="${encodeURIComponent(record.filename)}"`,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
});

export default app;
