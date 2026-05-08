export interface UploadResult {
  id: string;
  url: string;
  filename: string;
}

export interface UploadService {
  /** Upload a file via multipart/form-data; returns the public URL. */
  uploadFile(file: File): Promise<UploadResult>;
}
