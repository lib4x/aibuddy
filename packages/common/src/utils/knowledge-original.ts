/**
 * Media types for uploaded knowledge originals — always derived from the file's
 * extension, never taken from the client. A client-declared `image/svg+xml` or
 * `application/xhtml+xml` on a file named `x.pdf` would otherwise be stored, served
 * back and rendered as script in the app's origin. Only these three types ever
 * render (review pane, citation viewer); anything else — e.g. an Office file a
 * sidecar engine converts — is opaque bytes.
 */
const PREVIEWABLE_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

export const OPAQUE_MEDIA_TYPE = "application/octet-stream";

/** The media type an original with this filename is stored and served as. */
export function originalMediaTypeFor(filename: string): string {
  const ext = /\.[^.]+$/.exec(filename.toLowerCase())?.[0] ?? "";
  return PREVIEWABLE_TYPES[ext] ?? OPAQUE_MEDIA_TYPE;
}

/** Whether a media type is one of the few an original may be rendered as. */
export function isPreviewableOriginalType(mediaType: string): boolean {
  return Object.values(PREVIEWABLE_TYPES).includes(mediaType);
}
