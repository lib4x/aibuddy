/**
 * Storage Adapter — file storage abstraction.
 *
 * Server: R2 cloud or local filesystem
 * Desktop: local filesystem (app data directory)
 */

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
