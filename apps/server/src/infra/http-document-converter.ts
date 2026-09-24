/**
 * HTTP document converter — the `DocumentConverter` port over a local conversion
 * sidecar (PaddleOCR PP-StructureV3 / MinerU / docling … wrapped behind one small
 * contract). The sidecar runs inside the customer's network, so no document ever
 * leaves the deployment.
 *
 * Contract (the sidecar implements it; swapping engines never touches this file):
 *
 *   POST {baseUrl}/convert        multipart/form-data, field `file`
 *   200  { "engine": "paddle-ppstructure-v3",
 *          "pages": [{ "page": 1, "markdown": "…", "confidence": 0.96 }, …] }
 *   4xx/5xx { "error": "reason" }   → surfaced as the document's failure reason
 */

import { z } from "zod";

import { isConvertibleUpload, type DocumentConverter } from "@aibuddy/knowledge";

/** A 200-page scan on a modest GPU runs for minutes — give it room, but never hang forever. */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

const responseSchema = z.object({
  engine: z.string().min(1),
  pages: z.array(
    z.object({
      page: z.number().int().positive(),
      markdown: z.string(),
      confidence: z.number().min(0).max(1).nullish(),
    }),
  ),
});

const errorSchema = z.object({ error: z.string() });

export interface HttpDocumentConverterOptions {
  baseUrl: string;
  timeoutMs?: number;
}

export function createHttpDocumentConverter({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: HttpDocumentConverterOptions): DocumentConverter {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/convert`;

  return {
    accepts: isConvertibleUpload,
    async convert({ bytes, mediaType, filename }) {
      const form = new FormData();
      // Copy into a fresh ArrayBuffer-backed view — Blob rejects SharedArrayBuffer-typed views.
      form.append("file", new Blob([new Uint8Array(bytes)], { type: mediaType }), filename);

      const res = await fetch(endpoint, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const reason = errorSchema.safeParse(body);
        throw new Error(reason.success ? reason.data.error : `Converter responded ${res.status}`);
      }
      const parsed = responseSchema.safeParse(body);
      if (!parsed.success) throw new Error("Converter returned an unexpected response shape");
      return {
        engine: parsed.data.engine,
        pages: parsed.data.pages.map((p) => ({ page: p.page, markdown: p.markdown, confidence: p.confidence ?? null })),
      };
    },
  };
}
