/**
 * Routing quality — pure helpers for the expert editor's "name + description"
 * step.
 *
 * The lead agent only ever sees `slug + description`; that pair IS the routing
 * condition it matches a user request against. These helpers score how usable
 * that pair is BEFORE the expert is created: is the description long enough to
 * carry meaning, distinct from its siblings, does it say what comes back, does
 * it hint at when it applies.
 *
 * Deliberately dependency-free and synchronous — the editor calls them on every
 * keystroke. The bigram overlap is a local approximation of "these two
 * descriptions look the same to a router", NOT the server's embedding match; it
 * exists to flag obvious collisions while typing.
 */

/** A rival routing target — every other expert the lead agent can see. */
export interface RoutingCandidate {
  id: string;
  slug: string;
  description: string;
}

export interface RoutingMatch {
  id: string;
  slug: string;
  /** 0–1 overlap against the query. */
  score: number;
}

export type RoutingVerdict = "empty" | "no-match" | "ambiguous" | "matched";

export interface RoutingProbe {
  verdict: RoutingVerdict;
  top: RoutingMatch | null;
  runnerUp: RoutingMatch | null;
}

/** Below this an overlap is noise rather than a match. */
const MATCH_FLOOR = 0.06;
/** Two candidates this close are a coin flip for the router. */
const AMBIGUOUS_DELTA = 0.03;
/** Above this, two sibling descriptions read as the same routing condition. */
export const COLLISION_THRESHOLD = 0.34;

export const DESCRIPTION_MIN = 20;
export const DESCRIPTION_MAX = 140;

function toBigrams(text: string): Set<string> {
  const compact = text.toLowerCase().replace(/[\s，。、；：,.;:（）()"'`]/g, "");
  const grams = new Set<string>();
  for (let i = 0; i < compact.length - 1; i += 1) grams.add(compact.slice(i, i + 2));
  return grams;
}

/** 0–1 similarity between two descriptions (bigram containment). */
export function computeDescriptionOverlap(a: string, b: string): number {
  const left = toBigrams(a);
  const right = toBigrams(b);
  if (left.size === 0 || right.size === 0) return 0;
  let hits = 0;
  for (const gram of left) if (right.has(gram)) hits += 1;
  return hits / Math.min(left.size, right.size);
}

/**
 * Which expert a request would land on. `self` is the expert being edited; it
 * competes on equal terms with its siblings so the author can see themselves
 * lose a request they expected to win.
 */
export function pickRoutingTarget(
  query: string,
  self: RoutingCandidate,
  siblings: readonly RoutingCandidate[],
): RoutingProbe {
  if (query.trim().length === 0) return { verdict: "empty", top: null, runnerUp: null };

  const ranked: RoutingMatch[] = [self, ...siblings]
    .map((candidate) => ({
      id: candidate.id,
      slug: candidate.slug,
      score: computeDescriptionOverlap(query, `${candidate.description} ${candidate.slug}`),
    }))
    .sort((a, b) => b.score - a.score);

  const [top, runnerUp = null] = ranked;
  if (top.score < MATCH_FLOOR) return { verdict: "no-match", top: null, runnerUp: null };
  if (runnerUp !== null && top.score - runnerUp.score < AMBIGUOUS_DELTA) {
    return { verdict: "ambiguous", top, runnerUp };
  }
  return { verdict: "matched", top, runnerUp };
}

export const DESCRIPTION_CHECK_IDS = ["length", "distinct", "deliverable", "trigger"] as const;
export type DescriptionCheckId = (typeof DESCRIPTION_CHECK_IDS)[number];

export interface DescriptionCheck {
  id: DescriptionCheckId;
  ok: boolean;
}

export interface DescriptionQuality {
  checks: DescriptionCheck[];
  /** Highest overlap against any sibling — drives the "too close" warning. */
  nearestOverlap: number;
  /** Slug of that nearest sibling, when there is one. */
  nearestSlug: string | null;
  charCount: number;
}

/** Says what comes back (EN + ZH markers). */
const DELIVERABLE_RE =
  /(returns?|hands? back|delivers?|produces?|outputs?|report|shortlist|list|table|draft|交回|返回|输出|产出|给出|一份|名单|清单|表格|报告)/i;
/** Hints at when it applies. */
const TRIGGER_RE = /(use when|when |after |before |applies|适用|当|需要|用于|之后|之前|时)/i;

export function computeDescriptionQuality(
  description: string,
  siblings: readonly RoutingCandidate[],
): DescriptionQuality {
  const text = description.trim();
  const charCount = text.length;

  let nearestOverlap = 0;
  let nearestSlug: string | null = null;
  for (const sibling of siblings) {
    const overlap = computeDescriptionOverlap(text, sibling.description);
    if (overlap > nearestOverlap) {
      nearestOverlap = overlap;
      nearestSlug = sibling.slug;
    }
  }

  return {
    charCount,
    nearestOverlap,
    nearestSlug,
    checks: [
      { id: "length", ok: charCount >= DESCRIPTION_MIN && charCount <= DESCRIPTION_MAX },
      { id: "distinct", ok: charCount > 0 && nearestOverlap <= COLLISION_THRESHOLD },
      { id: "deliverable", ok: DELIVERABLE_RE.test(text) },
      { id: "trigger", ok: TRIGGER_RE.test(text) },
    ],
  };
}
