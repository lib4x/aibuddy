/**
 * Knowledge service composition — shared by the API process (routes) and the
 * worker (the `knowledge.convert` job), so both run the exact same pipeline.
 *
 * Binary conversion is enabled by `KNOWLEDGE_OCR_PROVIDER`:
 *   - `glm-ocr` — Zhipu GLM-OCR (`GLM_OCR_API_KEY`; `GLM_OCR_URL` defaults to the
 *     Zhipu cloud — point it at a self-hosted glmocr server when documents must not
 *     leave the deployment)
 *   - `sidecar` — any engine behind the generic `POST /convert` contract (`KNOWLEDGE_CONVERTER_URL`)
 *   - unset — Markdown / plain text only.
 * Originals go to R2 when configured, else to a local directory
 * (`KNOWLEDGE_FILES_DIR`) — the private-deployment default, which must be a volume
 * shared by the API and the worker.
 */

import { resolve } from "node:path";

import { createInlineJobQueue, createLocalFileStorage, type JobQueue } from "@aibuddy/core";
import {
  createGatewaySummarizer,
  createKnowledgeService,
  type DocumentConverter,
  type KnowledgeConversionDeps,
  type KnowledgeService,
} from "@aibuddy/knowledge";

import { createLogger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { createR2Client } from "@/lib/r2";
import { db } from "@/db";
import { createBullMQJobQueue } from "@/infra/bullmq-job-queue";
import { createGlmOcrConverter } from "@/infra/glm-ocr-converter";
import { createHttpDocumentConverter } from "@/infra/http-document-converter";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { createKnowledgeRepository } from "@/repositories/knowledge-repository";

const log = createLogger("knowledge");

function createConversionJobQueue(): JobQueue {
  const queues = process.env.JOB_QUEUE_MODE === "inline" ? null : getQueues();
  return queues ? createBullMQJobQueue(queues) : createInlineJobQueue(log);
}

/** The configured OCR engine, or null for a Markdown-only deployment. Misconfiguration fails fast at boot. */
function createConfiguredConverter(): DocumentConverter | null {
  const provider = process.env.KNOWLEDGE_OCR_PROVIDER;
  const timeoutMs = Number(process.env.KNOWLEDGE_CONVERTER_TIMEOUT_MS) || undefined;
  if (!provider) return null;
  if (provider === "glm-ocr") {
    const url = process.env.GLM_OCR_URL || undefined;
    const apiKey = process.env.GLM_OCR_API_KEY || undefined;
    if (!url && !apiKey) throw new Error("KNOWLEDGE_OCR_PROVIDER=glm-ocr needs GLM_OCR_API_KEY (cloud) or GLM_OCR_URL");
    if (!url) log.warn("knowledge.ocr_cloud", {}, "GLM-OCR uses the Zhipu cloud API — documents leave this deployment");
    return createGlmOcrConverter({ apiKey, url, timeoutMs });
  }
  if (provider === "sidecar") {
    const baseUrl = process.env.KNOWLEDGE_CONVERTER_URL;
    if (!baseUrl) throw new Error("KNOWLEDGE_OCR_PROVIDER=sidecar needs KNOWLEDGE_CONVERTER_URL");
    return createHttpDocumentConverter({ baseUrl, timeoutMs });
  }
  throw new Error(`Unknown KNOWLEDGE_OCR_PROVIDER "${provider}" (expected glm-ocr | sidecar)`);
}

export function buildKnowledgeService(): KnowledgeService {
  const converter = createConfiguredConverter();
  let conversion: KnowledgeConversionDeps | undefined;

  if (converter) {
    const r2 = createR2Client();
    const jobQueue = createConversionJobQueue();
    conversion = {
      converter,
      // createR2FileStorage's local fallback ignores `prefix` (every original would
      // collide as "original.pdf"), so the local case uses core's prefix-aware store.
      files: r2.enabled
        ? createR2FileStorage(r2)
        : createLocalFileStorage({ root: resolve(process.env.KNOWLEDGE_FILES_DIR ?? "data/knowledge-files") }),
      queue: {
        enqueue: (documentId) =>
          jobQueue.enqueue("knowledge.convert", { documentId }, () => service.runConversion(documentId)),
      },
    };
  }

  const service = createKnowledgeService(createKnowledgeRepository(db), {
    summarizer: createGatewaySummarizer(),
    conversion,
  });
  log.info("knowledge.conversion_mode", { enabled: Boolean(conversion) });
  return service;
}
