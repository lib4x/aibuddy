/**
 * GLM-OCR converter — the `DocumentConverter` port over Zhipu's `layout_parsing`
 * API (model `glm-ocr`).
 *
 * Two deployments, one wire format:
 *   - Zhipu cloud (default URL): documents are sent to Zhipu — NOT a data-never-
 *     leaves setup.
 *   - Self-hosted (`python -m glmocr.server`, MIT-licensed weights): point `url`
 *     at it; the server answers with the same MaaS-compatible fields
 *     (`md_results` / `layout_details` / `data_info`).
 *
 * API facts this adapter is built around (docs.bigmodel.cn → 文档解析):
 *   - `file` is a URL or a base64 data URI; PDF / JPG / PNG only
 *   - PDF ≤ 50 MB, ≤ 100 pages per call (`start_page_id` / `end_page_id`); image ≤ 10 MB
 *   - `layout_details` = one array of elements per page ({ label, content, bbox_2d, … });
 *     tables come back as HTML; no confidence score is reported
 */

import { z } from "zod";

import type { ConvertedPage, DocumentConverter } from "@aibuddy/knowledge";

export const GLM_OCR_CLOUD_URL = "https://open.bigmodel.cn/api/paas/v4/layout_parsing";

const ACCEPTED = /\.(pdf|png|jpe?g)$/i;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const PAGES_PER_CALL = 100;
/** One ≤100-page call; the GLM-OCR model is small, but a full batch still takes a while. */
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

/** Layout elements that are page furniture, not content — repeated on every page, pure noise for search. */
const SKIP_NATIVE_LABELS = new Set(["header", "footer", "page_number", "number", "header_image", "footer_image"]);

const elementSchema = z
  .object({
    index: z.number().optional(),
    label: z.string().optional(),
    native_label: z.string().optional(),
    content: z.string().nullish(),
  })
  .passthrough();

const responseSchema = z.object({
  md_results: z.string().nullish(),
  layout_details: z.array(z.unknown()).nullish(),
  data_info: z.object({ num_pages: z.number().int().nullish() }).passthrough().nullish(),
});

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

type LayoutElement = z.infer<typeof elementSchema>;

/** One layout element → Markdown, or null when it carries nothing searchable. */
function toMarkdownBlock(el: LayoutElement): string | null {
  const content = (el.content ?? "").trim();
  if (!content) return null;
  const native = (el.native_label ?? "").toLowerCase();
  if (SKIP_NATIVE_LABELS.has(native)) return null;

  switch (el.label) {
    case "image":
      return null; // content is an image URL — nothing to search
    case "formula":
      return content.startsWith("$$") ? content : `$$\n${content}\n$$`;
    case "table":
      return content; // HTML table — keeps merged cells intact
    default:
      if (/^#{1,6}\s/.test(content)) return content;
      if (native === "doc_title") return `# ${content}`;
      if (native === "paragraph_title") return `## ${content}`;
      return content;
  }
}

/** Per-page Markdown from `layout_details`; null when the shape isn't the per-page array we expect. */
function pagesFromLayout(layout: unknown[] | null | undefined, firstPage: number): ConvertedPage[] | null {
  if (!layout?.length || !layout.every(Array.isArray)) return null;
  return layout.map((elements, i) => {
    const blocks = (elements as unknown[])
      .map((raw) => elementSchema.safeParse(raw))
      .filter((r) => r.success)
      .map((r) => r.data)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map(toMarkdownBlock)
      .filter((b): b is string => b !== null);
    return { page: firstPage + i, markdown: blocks.join("\n\n"), confidence: null };
  });
}

export interface GlmOcrConverterOptions {
  apiKey?: string;
  /** Defaults to the Zhipu cloud endpoint; set to a self-hosted glmocr server for private deployments. */
  url?: string;
  timeoutMs?: number;
}

export function createGlmOcrConverter({
  apiKey,
  url = GLM_OCR_CLOUD_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: GlmOcrConverterOptions): DocumentConverter {
  async function callOnce(
    dataUri: string,
    range?: { start: number; end: number },
  ): Promise<z.infer<typeof responseSchema>> {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: "glm-ocr",
        file: dataUri,
        ...(range ? { start_page_id: range.start, end_page_id: range.end } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = errorSchema.safeParse(body);
      throw new Error(reason.success ? `GLM-OCR: ${reason.data.error.message}` : `GLM-OCR responded ${res.status}`);
    }
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) throw new Error("GLM-OCR returned an unexpected response shape");
    return parsed.data;
  }

  return {
    accepts: (filename) => ACCEPTED.test(filename),
    maxBytes: (filename) => (/\.pdf$/i.test(filename) ? MAX_PDF_BYTES : MAX_IMAGE_BYTES),

    async convert({ bytes, mediaType, filename }) {
      const isPdf = /\.pdf$/i.test(filename);
      const limit = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
      if (bytes.byteLength > limit) {
        throw new Error(
          `GLM-OCR accepts ${isPdf ? "PDFs" : "images"} up to ${limit / 1024 / 1024} MB — split or compress the file`,
        );
      }
      const mime =
        mediaType && mediaType !== "application/octet-stream" ? mediaType : isPdf ? "application/pdf" : "image/png";
      const dataUri = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

      if (!isPdf) {
        const res = await callOnce(dataUri);
        const pages = pagesFromLayout(res.layout_details, 1) ?? [
          { page: 1, markdown: res.md_results ?? "", confidence: null },
        ];
        return { engine: "glm-ocr", pages };
      }

      // PDFs: ≤100 pages per call. The first response's data_info.num_pages tells
      // us whether more ranges are needed.
      const pages: ConvertedPage[] = [];
      let start = 1;
      let total = Number.POSITIVE_INFINITY;
      while (start <= total) {
        const end = start + PAGES_PER_CALL - 1;
        const res = await callOnce(dataUri, { start, end });
        const numPages = res.data_info?.num_pages ?? null;
        const chunk = pagesFromLayout(res.layout_details, start);
        if (!chunk) {
          if (start > 1) throw new Error("GLM-OCR returned no per-page layout for a multi-part PDF");
          // No per-page layout on a single call: fall back to the whole-document Markdown as one page.
          return { engine: "glm-ocr", pages: [{ page: 1, markdown: res.md_results ?? "", confidence: null }] };
        }
        pages.push(...chunk);
        // Without num_pages, a short chunk means we've reached the end.
        if (numPages !== null) total = numPages;
        else if (chunk.length < PAGES_PER_CALL) break;
        start = end + 1;
      }
      return { engine: "glm-ocr", pages };
    },
  };
}
