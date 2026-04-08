/**
 * Upload Repository — DB record CRUD only.
 * File storage is handled by StorageAdapter (injected into service).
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
  url: string;
  storageType: string;
  bucket: string | null;
}

export interface UploadRepository {
  insert(data: UploadInsert): Promise<UploadRecord>;
  getById(id: string): Promise<UploadRecord | null>;
}
