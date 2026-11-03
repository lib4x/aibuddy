/**
 * Gateway-backed knowledge summarizer — implements the `KnowledgeSummarizer`
 * port with a cheap platform model via `aiGenerateText`. Generates the 1–2 line
 * document summary rendered into the agent's KB map at ingest time. Kept out of
 * the service (which stays model-agnostic) and wired at the composition root.
 */

import { aiGenerateText } from "@aibuddy/ai";

import type { KnowledgeSummarizer } from "./knowledge-service";

/** Cheap, fast, large-context model for one-shot summaries — override via env if needed. */
const DEFAULT_SUMMARY_MODEL = process.env.KNOWLEDGE_SUMMARY_MODEL ?? "google/gemini-2.5-flash";

/** Only the head of the document is needed to describe what it covers. */
const SUMMARY_EXCERPT_CHARS = 6000;
const SUMMARY_MAX_CHARS = 280;
/** Hard cap so a stalled gateway call can never hang ingestion. */
const SUMMARY_TIMEOUT_MS = 15_000;

const SUMMARY_INSTRUCTIONS = `You write a one to two sentence summary of an internal knowledge-base document. It feeds a map an AI agent scans to decide which document to open, so state concretely what the document covers and what it is about — real nouns, no marketing language. Plain text, no Markdown, under 240 characters.`;

export function createGatewaySummarizer(modelId: string = DEFAULT_SUMMARY_MODEL): KnowledgeSummarizer {
  return {
    async summarize({ title, markdown }) {
      const { text } = await aiGenerateText({
        modelId,
        instructions: SUMMARY_INSTRUCTIONS,
        prompt: `Title: ${title}\n\n---\n${markdown.slice(0, SUMMARY_EXCERPT_CHARS)}`,
        abortSignal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
      });
      return text.trim().slice(0, SUMMARY_MAX_CHARS);
    },
  };
}
