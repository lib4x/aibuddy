/**
 * Storage Adapter — file storage abstraction.
 *
 * Server: R2 cloud or local filesystem
 * Desktop: local filesystem (app data directory)
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface FileStorageResult {
  url: string;
  path: string;
  storageType: string;
  bucket: string | null;
}

export interface FileStorage {
  store(
    buffer: Buffer,
    filename: string,
    options?: { prefix?: string; mediaType?: string },
  ): Promise<FileStorageResult>;

  /**
   * Read stored bytes back, given the `path` returned by `store()`.
   * Used to serve private assets (deliverables) auth-gated through a route rather
   * than exposing the raw storage URL. Returns `null` when the object is absent.
   */
  read(path: string): Promise<Buffer | null>;
}

export interface LocalFileStorageOptions {
  /** Base directory files are written under. Created lazily on first `store()`. */
  root: string;
}

/**
 * `FileStorage` over the local filesystem — the default implementation shared by:
 *   - Desktop main process (root = `{userData}/files`, survives sandbox teardown
 *     and app restarts — the desktop counterpart of the server's R2 storage)
 *   - Server local development (no R2 configured, root = a local directory)
 *
 * Pure `node:fs` — the caller injects `root`, so nothing platform-specific
 * (Electron `app.getPath`, server env) leaks into core.
 */
export function createLocalFileStorage(options: LocalFileStorageOptions): FileStorage {
  const { root } = options;
  return {
    async store(buffer, filename, storeOptions) {
      const dir = storeOptions?.prefix ? join(root, storeOptions.prefix) : root;
      await mkdir(dir, { recursive: true });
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
