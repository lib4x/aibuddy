import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";

import { err, ok } from "@zapvol/common";
import { createUploadService } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { createR2Client } from "@/lib/r2";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { requireAuth } from "@/middleware/auth";
import { createUploadRepository } from "@/repositories/upload-repository";

const app = new Hono<AppEnv>();
const uploadService = createUploadService(
  createUploadRepository(db),
  createR2FileStorage(createR2Client()),
  createLogger("upload"),
);

const UPLOAD_DIR = join(process.cwd(), "uploads");

// POST /api/upload — multipart file upload (auth required)
// h() 的 handler 只拿 ctx,拿不到 c.req.formData(),所以走 requireAuth 中间件 + 裸 c。
// auth + RequestContext + 错误兜底都在 requireAuth / globalErrorHandler 里,这里只剩业务。
app.post("/", requireAuth, async (c) => {
  const user = c.get("user");
  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!file || !(file instanceof File)) {
    return c.json(err("VALIDATION", "No file provided"), 422);
  }
  const result = await uploadService.upload(user.id, file);
  return c.json(ok(result), 201);
});

// GET /api/upload/:filename — serve uploaded file
app.get("/:filename", async (c) => {
  const filename = c.req.param("filename");
  const filePath = join(UPLOAD_DIR, filename);

  if (!existsSync(filePath)) {
    return c.json(err("NOT_FOUND", "File not found"), 404);
  }

  const data = await readFile(filePath);
  const ext = filename.includes(".") ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase() : "";

  const mimeTypes: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    json: "application/json",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
  };

  const contentType = mimeTypes[ext] || "application/octet-stream";
  return new Response(data, {
    headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" },
  });
});

export default app;
