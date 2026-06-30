/**
 * Facts (Layer A) — the segmented engine's union-KNOWLEDGE leg, sibling to
 * the (now-removed) `visited` map but LLM-sourced: decisions / constraints /
 * ruled-out / facts the agent established, carried across turns by a deterministic
 * CODE union at read time (vs rolling, which folds them into the LLM narrative and
 * can drop them under drift). It holds what the agent KNOWS — not what it DID;
 * actions on the world are turn outcomes (narrative / Outcome), and their safety is
 * the tool guardrails' job, not compaction's.
 *
 *   - `parseFactsBlock`  — pull one turn's `<facts>` block out of the LLM text.
 *   - `mergeFacts`       — union across turns (per-category semantics below).
 *   - `appendFactsBlock` — render the grouped block into `## Task Context`.
 *
 * Why this exists: a segmented per-turn summary, once it ages out of the verbatim
 * window and drops to a one-line index, would otherwise lose its decisions /
 * ruled-out / constraints. It keeps those union-shaped facts alive
 * deterministically. Each entry carries a `view_turn(assistantId)` recovery anchor.
 */

import type { FactEntry } from "@zapvol/common";

const FACT_CATEGORIES = new Set<FactEntry["category"]>(["decision", "constraint", "ruled_out", "finding"]);
const CONFIDENCES = new Set<FactEntry["confidence"]>(["verified", "assumed", "reported"]);

/**
 * Categories that SUPERSEDE by topic — a later turn's entry on the same topic
 * REPLACES the earlier one (recency wins). The rest (`ruled_out`) are **append-only**:
 * each is a distinct failure that must never be folded away — dropping one would
 * reintroduce the dead-end re-exploration the facts prevent.
 */
const SUPERSEDING = new Set<FactEntry["category"]>(["decision", "constraint", "finding"]);

/**
 * Pull one turn's `<facts>` block from the LLM response. Canonical line is
 * `category | topic | confidence | statement` (statement may itself contain `|`).
 * `assistantId` is stamped in CODE (the LLM never emits it).
 *
 * Tolerant by design — a format slip must not silently drop an entry:
 *   - missing block → `[]`; lines without a valid category → skipped.
 *   - 3-field line (confidence omitted) → confidence defaults to `reported`.
 *   - 4+ fields with an invalid confidence token → `reported`, rest is the statement.
 * Only category + a non-empty topic + statement are truly required.
 */
export function parseFactsBlock(text: string, assistantId: string): FactEntry[] {
  const m = text.match(/<facts>([\s\S]*?)<\/facts>/i);
  if (!m) return [];
  const out: FactEntry[] = [];
  for (const raw of m[1].split("\n")) {
    const line = raw.replace(/^\s*[-*]\s*/, "").trim(); // tolerate a markdown bullet prefix
    if (!line || !line.includes("|")) continue;
    const parts = line.split("|");
    if (parts.length < 3) continue;
    const category = parts[0].trim().toLowerCase() as FactEntry["category"];
    if (!FACT_CATEGORIES.has(category)) continue;
    const topic = parts[1].trim();

    // confidence occupies the 3rd field only when 4+ fields are present; a 3-field
    // line omitted it. An invalid/missing token → `reported` (never drop the entry).
    let confidence: FactEntry["confidence"] = "reported";
    let statement: string;
    if (parts.length >= 4) {
      const confRaw = parts[2].trim().toLowerCase() as FactEntry["confidence"];
      if (CONFIDENCES.has(confRaw)) confidence = confRaw;
      statement = parts.slice(3).join("|").trim(); // statement keeps any inner `|`
    } else {
      statement = parts[2].trim();
    }
    if (topic.length === 0 || statement.length === 0) continue;
    out.push({ category, topic, confidence, statement, assistantId });
  }
  return out;
}

/**
 * Union `next` into `prev`. SUPERSEDING categories dedupe by `(category:topic)`,
 * recency (next) wins in place (keeps first-seen order); append-only categories
 * keep every entry, dropping only an exact (category+topic+statement) duplicate
 * (idempotency guard against re-extraction). No cap — natural dedup/append bounds
 * growth by DISTINCT topics, not by turns, and dropping a ruled_out would reintroduce
 * exactly the dead-end re-exploration the facts prevent.
 */
export function mergeFacts(prev: readonly FactEntry[], next: readonly FactEntry[]): FactEntry[] {
  const result: FactEntry[] = prev.map((e) => ({ ...e }));
  const keyOf = (e: FactEntry): string => `${e.category}:${e.topic.toLowerCase()}`;
  for (const e of next) {
    if (SUPERSEDING.has(e.category)) {
      const idx = result.findIndex((r) => keyOf(r) === keyOf(e));
      if (idx >= 0) result[idx] = { ...e };
      else result.push({ ...e });
    } else {
      const dup = result.some(
        (r) => r.category === e.category && r.topic === e.topic && r.statement === e.statement,
      );
      if (!dup) result.push({ ...e });
    }
  }
  return result;
}

/**
 * Render the grouped facts into `sections` (the `## Task Context` block). Pure —
 * mutates the passed array, no IO. No-op when empty. `verified` entries render plain,
 * others carry a confidence tag so the agent knows what to trust vs re-check.
 */
export function appendFactsBlock(sections: string[], facts: readonly FactEntry[]): void {
  if (facts.length === 0) return;
  const groups: { cat: FactEntry["category"]; title: string }[] = [
    { cat: "decision", title: "Decisions" },
    { cat: "constraint", title: "Constraints" },
    { cat: "ruled_out", title: "Ruled Out (do NOT retry)" },
    { cat: "finding", title: "Findings" },
  ];
  for (const { cat, title } of groups) {
    const items = facts.filter((e) => e.category === cat);
    if (items.length === 0) continue;
    sections.push(`### ${title}`);
    for (const e of items) {
      const tag = e.confidence === "verified" ? "" : ` [${e.confidence}]`;
      sections.push(`- ${e.statement}${tag} (view_turn(${e.assistantId}))`);
    }
    sections.push("");
  }
}

/**
 * Distinct `category:topic` keys, oldest→newest. Fed back into the segmented prompt as a
 * READ-ONLY alignment list so the model reuses an existing key for a known subject instead
 * of guessing a new one (the topic-drift fix). Read-only: it never rewrites prior entries,
 * so it preserves the engine's drift-free property.
 */
export function factTopics(facts: readonly FactEntry[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of facts) {
    const key = `${f.category}:${f.topic}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}
