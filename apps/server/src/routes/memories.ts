import { Hono } from "hono";

import { AppError } from "@aibuddy/errors";
import { createUserMemoryService } from "@aibuddy/memory";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";

const app = new Hono<AppEnv>();
const log = createLogger("memory");

/**
 * Guard against path traversal — the management surface only ever addresses flat `.md`
 * basenames (the list returns basenames). Reject anything with separators or `..` before
 * it reaches the fs-backed store, which resolves via `path.join` without a jail.
 */
function safeFilename(raw: string): string {
  const name = decodeURIComponent(raw);
  if (name.includes("/") || name.includes("\\") || name.includes("..") || !name.endsWith(".md")) {
    throw AppError.validation("Invalid memory filename");
  }
  return name;
}

// GET /api/memories — the current user's memory headers (newest first).
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return createUserMemoryService({ userId: user.id, log }).scanMemories();
  }),
);

// GET /api/memories/:filename — one memory, full body.
app.get(
  "/:filename",
  h({ auth: true }, async ({ user, params }) => {
    const filename = safeFilename(params.filename);
    const memory = await createUserMemoryService({ userId: user.id, log }).readMemory(filename);
    if (!memory) throw AppError.notFound(`Memory "${filename}" not found`);
    return memory;
  }),
);

// DELETE /api/memories/:filename — delete one memory.
app.delete(
  "/:filename",
  h({ auth: true }, async ({ user, params }) => {
    const filename = safeFilename(params.filename);
    await createUserMemoryService({ userId: user.id, log }).deleteMemory(filename);
    return { deleted: true };
  }),
);

// DELETE /api/memories — clear all of the current user's memories.
app.delete(
  "/",
  h({ auth: true }, async ({ user }) => {
    return createUserMemoryService({ userId: user.id, log }).clearAll();
  }),
);

export default app;
