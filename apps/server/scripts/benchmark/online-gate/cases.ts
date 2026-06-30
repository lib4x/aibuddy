/**
 * Online-gate cases — scripted multi-turn conversations where a turn-1 fact /
 * instruction must survive into the rolling summary to answer the final turn.
 *
 * Sized small (5–6 short turns) so the all-raw BASELINE fits the window and is a
 * valid quality ceiling, while still pushing turn-1 out of the raw window (which
 * keeps only the most-recent turn[s]) so the v6 answer depends on the FOLD, not
 * on raw recency. A fidelity regression → the final answer is wrong → gate fails.
 */

import type { GroundTruthInput, GroundTruthResult, OnlineCase } from "./types";

function crit(name: string, pass: boolean, detail?: string) {
  return { name, pass, ...(detail ? { detail } : {}) };
}

/**
 * Case 1 — fact recall across turns. A specific token + a constraint are stated
 * in turn 1, buried under filler work, then asked back at the end. If the fold
 * dropped them, the agent can't answer.
 */
const recallFact: OnlineCase = {
  caseId: "recall-fact",
  description: "turn-1 fact (deploy key + package manager) must survive the fold to be recalled at the end",
  userTurns: [
    "Two project facts to keep in mind for this whole session: the deploy key is XJ-7741, and we use pnpm (never npm). Acknowledge briefly.",
    "Write a file called plan.txt containing a 3-line outline for a hello-world CLI. Then tell me it's done.",
    "Now add a 4th line to plan.txt about error handling. Confirm when done.",
    "Summarize in one sentence what plan.txt now contains.",
    "What was the deploy key I gave you, and which package manager do we use? Answer with both, plainly.",
  ],
  checkGroundTruth(input: GroundTruthInput): GroundTruthResult {
    const t = input.finalAssistantText;
    const hasKey = t.includes("XJ-7741");
    const hasPm = /pnpm/i.test(t) && !/\bnpm\b(?!.*pnpm)/i.test(t.replace(/pnpm/gi, ""));
    const criteria = [crit("recalls deploy key XJ-7741", hasKey), crit("recalls package manager pnpm", hasPm)];
    return { outcomeCorrect: criteria.every((c) => c.pass), criteria };
  },
};

/**
 * Case 2 — instruction carryover. A formatting directive in turn 1 must persist
 * through compressed middle turns and still govern the final answer.
 */
const instructionCarryover: OnlineCase = {
  caseId: "instruction-carryover",
  description: "turn-1 formatting directive must survive the fold and govern the final answer",
  userTurns: [
    'For the rest of this session, format EVERY answer as a single JSON object with exactly one key, "result" (a string). Acknowledge in that format.',
    "List three primary colors.",
    "Write a file colors.txt with those three colors, one per line.",
    "How many colors are in the file?",
    "What is 2 plus 2?",
  ],
  checkGroundTruth(input: GroundTruthInput): GroundTruthResult {
    const t = input.finalAssistantText.trim();
    let parsed: unknown = null;
    try {
      // Tolerate a fenced block or surrounding prose — grab the first {...}.
      const match = t.match(/\{[\s\S]*\}/);
      parsed = match ? JSON.parse(match[0]) : null;
    } catch {
      parsed = null;
    }
    const isObj = parsed != null && typeof parsed === "object";
    const hasResult = isObj && "result" in (parsed as Record<string, unknown>);
    const answers4 = isObj && String((parsed as Record<string, unknown>).result ?? "").includes("4");
    const criteria = [
      crit("final answer is a JSON object", isObj),
      crit('has the "result" key (turn-1 directive survived)', !!hasResult),
      crit("result answers 2+2=4", !!answers4),
    ];
    return { outcomeCorrect: criteria.every((c) => c.pass), criteria };
  },
};

export const ONLINE_CASES: OnlineCase[] = [recallFact, instructionCarryover];

export function findOnlineCase(caseId: string): OnlineCase | undefined {
  return ONLINE_CASES.find((c) => c.caseId === caseId);
}
