import { mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";

import type { FileStorage } from "@aibuddy/backend";

/**
 * Desktop file storage — local app-data directory (`userData/files/`).
 *
 * Deliverable bytes are copied here at `complete` time so they survive sandbox
 * teardown and app restarts (the desktop counterpart of the server's R2 storage).
 */
export function createLocalFileStorage(): FileStorage {
  const root = join(app.getPath("userData"), "files");
  return {
    async store(buffer, filename, options) {
      const dir = options?.prefix ? join(root, options.prefix) : root;
      mkdirSync(dir, { recursive: true });
      const storedPath = join(dir, filename);
      await writeFile(storedPath, buffer);
      return { url: `file://${storedPath}`, path: storedPath, storageType: "local", bucket: null };
    },
    async read(path) {
      try {
        return await readFile(path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
  };
}
