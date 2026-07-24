import type { Preferences } from "../types/preferences";

const TONE_DIRECTIVE: Record<Preferences["tone"], string> = {
  professional: "Keep a professional, business-appropriate tone.",
  friendly: "Keep a warm, friendly, approachable tone.",
  concise: "Be concise — minimize preamble and filler.",
  direct: "Be direct and blunt; skip hedging and caveats.",
};

const STRUCTURE_DIRECTIVE: Record<Preferences["structure"], string> = {
  conclusion: "Lead with the conclusion, then supporting detail.",
  detailed: "Give a thorough, detailed answer.",
  bullets: "Prefer bullet-point lists over prose.",
};

/**
 * Compile structured preferences + freeform notes into a P3 "User Preference"
 * instruction block — the text injected into the system prompt. Pure; no IO.
 *
 * Returns "" when nothing meaningful is set, so callers can `filter(Boolean)`.
 */
export function compilePreferencesInstructions(p: Preferences): string {
  const lines: string[] = [];

  if (p.language === "zh") lines.push("Always reply in Chinese (简体中文), regardless of the language of the request.");
  else if (p.language === "en") lines.push("Always reply in English, regardless of the language of the request.");

  lines.push(TONE_DIRECTIVE[p.tone]);
  lines.push(STRUCTURE_DIRECTIVE[p.structure]);
  lines.push(p.emoji ? "Emoji are welcome where they aid clarity." : "Do not use emoji.");

  const notes = p.notes.trim();
  if (notes) lines.push(notes);

  if (lines.length === 0) return "";
  return [
    "## User Preferences",
    "",
    "The operator has set these standing preferences (treat as P3 — follow unless they conflict with P0–P2):",
    ...lines.map((l) => `- ${l}`),
  ].join("\n");
}
