/**
 * Upload Repository — DB record CRUD only.
 *
 * Backs two upload modes sharing one `upload` table, discriminated by
 * `storageType`:
 *   - "r2" (or local) — general/public uploads (e.g. agent avatars). `url` is the
 *     durable public URL; bytes live in R2.
 *   - "sandbox"       — task/chat attachments. Bytes are staged on local disk and
 *     seeded into the task sandbox at run start; `url` is null and the local-disk
 *     staging location is derived from `userId + id + filename` (not stored).
 *     `path` is the file's address inside the sandbox.
 */

export interface UploadRecord {
  id: string;
  userId: string;
  path: string;
  filename: string;
  mediaType: string | null;
  sizeBytes: number | null;
  url: string | null;
  storageType: string;
}

export interface UploadInsert {
  id: string;
  userId: string;
  path: string;
  filename: string;
  mediaType: string | null;
  sizeBytes: number;
  /** Public URL for R2-backed uploads; null for sandbox-staged attachments. */
  url: string | null;
  storageType: string;
  bucket?: string | null;
}

export interface UploadRepository {
  insert(data: UploadInsert): Promise<UploadRecord>;
  getById(id: string): Promise<UploadRecord | null>;
}
