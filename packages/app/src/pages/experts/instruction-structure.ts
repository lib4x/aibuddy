/**
 * Instruction structure — pure helpers for the expert editor's instruction step.
 *
 * The instruction text IS the system prompt: one editable document, authored by
 * the user, in the order the user chose. These helpers never rewrite it. They
 * only (a) report which structural parts are present, (b) place a new block at
 * the right position when the user accepts a suggestion.
 *
 * Detection is marker-based and bilingual (en + zh). It is a linting signal, not
 * parsing: a passing check means "a line that looks like this part exists and
 * carries content", never "this part is good".
 */

export const INSTRUCTION_PARTS = ["role", "steps", "guard", "output", "fallback"] as const;
export type InstructionPart = (typeof INSTRUCTION_PARTS)[number];

export interface InstructionStructure {
  present: Record<InstructionPart, boolean>;
  missing: InstructionPart[];
  /** How many of the five parts are present (0–5). */
  score: number;
  /** Characters excluding whitespace and unfilled `(...)` placeholders. */
  charCount: number;
}

/** Below this the text is likely still an untouched skeleton. */
export const INSTRUCTION_MIN_CHARS = 120;
/** Above this, prompt length is working against reliability. */
export const INSTRUCTION_MAX_CHARS = 2500;
/** A marked line needs this many real characters after the marker to count. */
const MIN_CONTENT_AFTER_MARKER = 4;

/** `(…)` / `（…）` placeholders are scaffolding, not content. */
function stripPlaceholders(text: string): string {
  return text.replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "");
}

function hasContentAfter(lines: readonly string[], marker: RegExp): boolean {
  return lines.some((line) => {
    const match = line.match(marker);
    if (match === null) return false;
    return line.slice(match[0].length).replace(/[\s：:、,，.。]/g, "").length >= MIN_CONTENT_AFTER_MARKER;
  });
}

const ROLE_RE = /^\s*(you are|your role|你是|你的角色|职责是)/i;
const STEP_RE = /^\s*(\d+[.、)]|第[一二三四五六七八九十]+步|first|首先)[\s:：,，]*/i;
const GUARD_RE = /^\s*[-·•*]?\s*(never|do not|don't|must not|avoid|不得|不要|禁止|不允许|避免)\s*/i;
const OUTPUT_RE = /^\s*(output|deliverable|returns?|format|fields?|产出|输出|返回|交回|形态|字段)[\s:：]/i;
const FALLBACK_HIT_RE =
  /(insufficient|unclear|cannot determine|missing (information|data)|信息不足|无法判断|不确定|缺少)/i;
const FALLBACK_ACTION_RE = /(stop|ask|report back|escalate|hand back|停下|回报|上报|询问|不要自行)/i;

export function computeInstructionStructure(text: string): InstructionStructure {
  const clean = stripPlaceholders(text);
  const lines = clean.split("\n");

  const present: Record<InstructionPart, boolean> = {
    role: hasContentAfter(lines, ROLE_RE),
    steps: hasContentAfter(lines, STEP_RE),
    guard: hasContentAfter(lines, GUARD_RE),
    output: hasContentAfter(lines, OUTPUT_RE),
    fallback: FALLBACK_HIT_RE.test(clean) && FALLBACK_ACTION_RE.test(clean),
  };

  const missing = INSTRUCTION_PARTS.filter((part) => present[part] === false);
  return {
    present,
    missing,
    score: INSTRUCTION_PARTS.length - missing.length,
    charCount: clean.replace(/\s/g, "").length,
  };
}

/**
 * Canonical section order — role → steps → fallback → guard → output → example.
 * Used to place an accepted block where it belongs instead of appending it to
 * the end, which would scatter the document as suggestions accumulate.
 */
const SECTION_RANKS: readonly [RegExp, number][] = [
  [ROLE_RE, 10],
  [/^\s*(context|background|背景)[\s:：]/i, 20],
  [/^\s*(how you work|method|工作方式|方法)[\s:：]/i, 30],
  [STEP_RE, 31],
  [FALLBACK_HIT_RE, 39],
  [/^\s*(never|do not|不要做的事|边界)[\s:：]/i, 40],
  [GUARD_RE, 41],
  [OUTPUT_RE, 50],
  [/^\s*(example|示例|产出示例)[\s:：]/i, 60],
];
const DEFAULT_RANK = 35;

function rankFor(block: string): number {
  const firstLine = block.split("\n")[0].trim();
  for (const [pattern, rank] of SECTION_RANKS) if (pattern.test(firstLine)) return rank;
  return DEFAULT_RANK;
}

/**
 * Is this paragraph still an unfilled stub — a heading plus `(…)` placeholders and
 * nothing else? A skeleton section counts as absent, so an accepted block replaces
 * it instead of sitting next to it.
 */
function isStub(paragraph: string): boolean {
  const rows = paragraph.split("\n").slice(1);
  const body = rows.length > 0 ? rows : paragraph.split("\n");
  return (
    body
      .map((line) =>
        line
          .replace(/（[^）]*）/g, "")
          .replace(/\([^)]*\)/g, "")
          .replace(/^\s*[-·•]?\s*\d*[.、)]?\s*[^：:]{0,6}[：:]/, "")
          .replace(/^\s*[-·•]\s*(never|不得)/i, "")
          .replace(/[\s：:、,，.。\-·•]/g, ""),
      )
      .join("").length < 2
  );
}

/**
 * Insert `block` at its canonical position — but never create a second copy of a
 * section that already exists: an unfilled stub of the same rank is REPLACED, a
 * section that already has real content is MERGED into (the incoming heading is
 * dropped when it matches). Two "Output:" headings in one prompt is exactly the
 * contradiction this editor exists to prevent.
 */
export function insertInstructionBlock(text: string, block: string): string {
  if (text.trim().length === 0) return block;
  const blocks = text.split(/\n{2,}/).filter((paragraph) => paragraph.trim().length > 0);
  const rank = rankFor(block);
  const sameRankAt = blocks.findIndex((paragraph) => rankFor(paragraph) === rank);

  if (sameRankAt !== -1) {
    const existing = blocks[sameRankAt];
    if (isStub(existing)) {
      blocks[sameRankAt] = block;
    } else {
      const incoming = block.split("\n");
      const sameHeading = incoming[0].trim() === existing.split("\n")[0].trim();
      blocks[sameRankAt] = `${existing.replace(/\s*$/, "")}\n${sameHeading ? incoming.slice(1).join("\n") : block}`;
    }
    return blocks.join("\n\n");
  }

  const insertAt = blocks.findIndex((paragraph) => rankFor(paragraph) > rank);
  blocks.splice(insertAt === -1 ? blocks.length : insertAt, 0, block);
  return blocks.join("\n\n");
}

/**
 * Turn a free-text answer into a block for `part`. Answers are split on commas /
 * semicolons so "read the JD, dedupe, then score" becomes a numbered list — the
 * shape the model follows most reliably.
 *
 * `heading` / `prefix` come from i18n so the produced prompt is in the user's
 * language; this module owns the shape, never the wording.
 */
export interface InstructionBlockParams {
  part: InstructionPart;
  answer: string;
  heading: string;
  prefix: string;
  /** Sentence terminator for the active locale ("." / "。") — i18n owns punctuation. */
  terminator: string;
}

export function buildInstructionBlock({ part, answer, heading, prefix, terminator }: InstructionBlockParams): string {
  const value = answer.trim().replace(/[。.]\s*$/, "");
  const items = value
    .split(/[，,；;、]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  if (part === "steps") return `${heading}\n${items.map((item, index) => `${index + 1}. ${item}`).join("\n")}`;
  if (part === "guard") return `${heading}\n${items.map((item) => `- ${prefix}${item}`).join("\n")}`;
  if (part === "output") return `${heading}\n${prefix}${value}`;
  return `${prefix}${value}${terminator}`;
}
