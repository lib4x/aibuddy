/**
 * Decode an uploaded knowledge document to text.
 *
 * v1 accepts standard Markdown / plain text only. PDFs, docx, and other binary
 * formats are out of scope — the user converts them to Markdown first and
 * uploads the `.md`. Keeping the pipeline to one clean input format is
 * deliberate: the goal is to validate that a Markdown knowledge base works for
 * the agent, without extraction/OCR noise.
 */

import { AppError } from "@aibuddy/errors";

function isTextFile(mediaType: string, name: string): boolean {
  return mediaType.startsWith("text/") || /\.(md|markdown|txt|text)$/.test(name);
}

/** Decode text bytes; throw `AppError.validation` on a non-text upload. */
export function extractText(bytes: Uint8Array, mediaType: string | null, filename?: string): string {
  const type = (mediaType ?? "").toLowerCase();
  const name = (filename ?? "").toLowerCase();

  if (!isTextFile(type, name)) {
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
