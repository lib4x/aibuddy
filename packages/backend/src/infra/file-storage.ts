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
}
