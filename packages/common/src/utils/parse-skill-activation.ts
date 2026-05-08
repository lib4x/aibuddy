/**
 * Parse `/skill-name` activation tokens from raw user input.
 *
 * `scanSkillSegments` is the single source of truth — every other helper
 * (server-side `parseSkillActivation`, picker `getSkillSlashState`, mirror
 * rendering) derives its view from the same segment stream. One regex,
 * one scanner, no drift between server and client behaviour.
 *
 * Rules:
 * - Only **leading consecutive** `/word` tokens are recognized. Once non-slash
 *   content starts, scanning stops — `/foo` mid-text or in URLs/paths
 *   (`/etc/passwd`, `/usr/bin/env`) stays as plain text.
 * - A `/word` followed by whitespace = completed skill (`type: "skill"`).
 * - A `/word` at end-of-input = partial / in-flight (`type: "partial"`).
 *   The server treats it as a skill (same as completed); the picker treats
 *   it as the active query.
 * - A `/word` followed by non-whitespace = path-like, NOT a slash command.
 * - Skill name pattern: leading letter, then `[a-zA-Z0-9_-]*`.
 */

const SKILL_NAME_PATTERN = /^\/([a-zA-Z][\w-]*)/;

export type SkillSegment =
  /** `/word` followed by whitespace — fully committed skill activation. */
  | { type: "skill"; name: string; raw: string }
  /** `/word` at EOF — partial / in-flight; picker UI uses this. */
  | { type: "partial"; name: string; raw: string }
  /** Anything else, after slash scanning stops. */
  | { type: "text"; raw: string };

/**
 * Scan input into ordered segments. `raw` of each segment, concatenated,
 * reconstructs the original input byte-for-byte:
 *
 *   `text === segments.map(s => s.raw).join("")`
 *
 * This invariant lets callers slice/replace segments without losing
 * whitespace.
 *
 * Whitespace policy: each `skill` segment's `raw` includes any whitespace
 * that follows it (separator before the next segment). The `partial`
 * segment is always last and consumes any LEADING whitespace. Net effect:
 * concatenated raws == original text, AND `prefix = sum of completed
 * segments' raws` always ends with a separator if it was present.
 */
export function scanSkillSegments(text: string): SkillSegment[] {
  const segments: SkillSegment[] = [];
  let i = 0;

  while (i < text.length) {
    const wsMatch = text.slice(i).match(/^\s+/);
    const wsLen = wsMatch?.[0].length ?? 0;
    const slashStart = i + wsLen;

    // Bare trailing slash (`/` with nothing after) — emit an empty-name
    // partial so the picker UI can react ("user just typed /, show full
    // list"). Server-side `parseSkillActivation` skips empty-name partials
    // for activation but preserves their raw in cleanText, matching the
    // pre-existing "bare slash is text" semantics.
    if (text.slice(slashStart) === "/") {
      segments.push({ type: "partial", name: "", raw: text.slice(i) });
      return segments;
    }

    const slashMatch = text.slice(slashStart).match(SKILL_NAME_PATTERN);
    if (!slashMatch) {
      // No leading slash here — everything from i onwards is plain text.
      segments.push({ type: "text", raw: text.slice(i) });
      return segments;
    }

    const slashEnd = slashStart + slashMatch[0].length;
    const after = text.charAt(slashEnd);

    if (after === "") {
      // EOF-terminated — partial / in-flight.
      segments.push({
        type: "partial",
        name: slashMatch[1],
        raw: text.slice(i),
      });
      return segments;
    }

    if (!/\s/.test(after)) {
      // Path-like (`/etc/passwd`) — abandon slash scanning; rest is text.
      segments.push({ type: "text", raw: text.slice(i) });
      return segments;
    }

    // Whitespace-terminated — completed skill. Consume the run of
    // whitespace into THIS segment so concatenation preserves separators.
    let end = slashEnd;
    while (end < text.length && /\s/.test(text[end]!)) end++;
    segments.push({
      type: "skill",
      name: slashMatch[1],
      raw: text.slice(i, end),
    });
    i = end;
  }

  return segments;
}

// ============================================================================
// Server-canonical parse — what `applyUserSkillActivations` consumes.
// ============================================================================

export interface ParsedSkillActivation {
  /** Skills in order of first occurrence; deduped. */
  skills: string[];
  /** User text with all leading `/skill` tokens stripped. */
  cleanText: string;
}

export interface ParseSkillActivationOptions {
  /**
   * When provided, slash tokens whose name is NOT in this set are demoted to
   * plain text — their `raw` ends up in `cleanText` instead of `skills`.
   *
   * Without this option (default), any syntactically-valid `/<name>` is
   * extracted as a skill name regardless of whether it actually exists in
   * the registry. That matches pre-existing server-side semantics where
   * unknown names produce a `skill_not_found` failure rather than being
   * silently treated as content.
   *
   * Pass a known-skill set when you want unknown slash tokens (e.g. typos
   * like `/xyz hello`) to flow through as user content with no failure
   * surfacing. Recommended for both the server's resolution path and the
   * UI's chip-rendering path so they stay consistent.
   */
  knownSkills?: ReadonlySet<string>;
}

export function parseSkillActivation(raw: string, opts: ParseSkillActivationOptions = {}): ParsedSkillActivation {
  const segments = scanSkillSegments(raw);
  const seen = new Set<string>();
  const skills: string[] = [];
  const textParts: string[] = [];
  const knownSkills = opts.knownSkills;

  for (const seg of segments) {
    if (seg.type === "text") {
      textParts.push(seg.raw);
      continue;
    }
    // Empty-name partial = bare trailing `/`. Not an activation; preserve
    // the raw so an accidentally-submitted bare slash still shows up as
    // user content rather than being silently dropped.
    if (!seg.name) {
      textParts.push(seg.raw);
      continue;
    }
    // Registry-aware filter: a name not in the known set is treated as
    // user-typed content, no `skill_not_found` failure surfaced.
    if (knownSkills && !knownSkills.has(seg.name)) {
      textParts.push(seg.raw);
      continue;
    }
    if (!seen.has(seg.name)) {
      seen.add(seg.name);
      skills.push(seg.name);
    }
  }

  return { skills, cleanText: textParts.join("").replace(/^\s+/, "") };
}

// ============================================================================
// Picker-side state — derived from the same segment stream.
// ============================================================================

export type SkillSlashState =
  | { active: false }
  | {
      active: true;
      /** Already-completed `/<name> ` tokens (with separator whitespace). */
      prefix: string;
      /** The partial slash word being typed (without leading `/`). */
      query: string;
    };

/**
 * The picker is "active" only when the user is in pure slash-typing mode —
 * input contains zero text segments AND ends in a `partial`. Once any
 * non-slash content appears, the picker stays closed.
 */
export function getSkillSlashState(text: string): SkillSlashState {
  const segments = scanSkillSegments(text);

  for (const seg of segments) {
    if (seg.type === "text") return { active: false };
  }

  const last = segments[segments.length - 1];
  if (!last || last.type !== "partial") return { active: false };

  const prefix = segments
    .slice(0, -1)
    .map((s) => s.raw)
    .join("");
  return { active: true, prefix, query: last.name };
}
