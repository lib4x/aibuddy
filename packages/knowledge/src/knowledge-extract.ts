/**
 * Decode an uploaded text knowledge document (Markdown / plain text).
 *
 * Text uploads take the inline import path. Binary originals (PDF / scans /
 * Office) go through the async conversion pipeline instead (`DocumentConverter`)
 * when the deployment configures one; without it they are rejected here.
 */

import { AppError } from "@aibuddy/errors";

/** Markdown / plain text, by media type or extension. */
export function isTextUpload(mediaType: string | null, filename?: string): boolean {
  const type = (mediaType ?? "").toLowerCase();
  const name = (filename ?? "").toLowerCase();
  return type.startsWith("text/") || /\.(md|markdown|txt|text)$/.test(name);
}

/** Decode text bytes; throw `AppError.validation` on a non-text upload. */
export function extractText(bytes: Uint8Array, mediaType: string | null, filename?: string): string {
  if (!isTextUpload(mediaType, filename)) {
    throw AppError.validation(
      "Only Markdown or plain-text files are supported. Convert PDFs or documents to Markdown first, then upload the .md file.",
    );
  }
  // Decode as UTF-8, failing loudly on invalid bytes (e.g. a GBK-encoded Chinese
  // .txt or a mislabeled binary) rather than silently producing mojibake.
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw AppError.validation(
      "The file isn't valid UTF-8 text. Re-save it as UTF-8 (most editors: “Save with Encoding → UTF-8”) and upload again.",
    );
  }
}
