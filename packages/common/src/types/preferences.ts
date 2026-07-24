/**
 * Preferences — the operator's standing answer preferences.
 *
 * Two scopes (model B):
 *   - global default: stored on the user, applied to every task and chat
 *   - per-conversation override: stored on a conversation, inherits the default
 *
 * The structured picks + freeform notes compile (via `compilePreferencesInstructions`)
 * into a P3 "User Preference" instruction block that injects into the system prompt.
 */
export interface Preferences {
  language: "auto" | "zh" | "en";
  tone: "professional" | "friendly" | "concise" | "direct";
  structure: "conclusion" | "detailed" | "bullets";
  emoji: boolean;
  notes: string;
}

/**
 * What a stored preference revision is scoped to (polymorphic source). Scope is
 * always `(sourceType, sourceId)`:
 *   - "user"         → the operator's global default; sourceId = userId
 *   - "conversation" → a chat conversation override; sourceId = conversationId
 *   - "task"         → a task override (future); sourceId = taskId
 */
export type PreferenceSourceType = "user" | "conversation" | "task";

/** A preference's polymorphic owner — passed as one unit so the type/id pair never drifts apart. */
export interface PreferenceSource {
  type: PreferenceSourceType;
  id: string;
}

export const PREFERENCES_NOTES_MAX = 1000;

export const DEFAULT_PREFERENCES: Preferences = {
  language: "auto",
  tone: "professional",
  structure: "conclusion",
  emoji: false,
  notes: "",
};

/** Whether a preferences value is untouched — drives the "customized" dot on the composer/panel. */
export function isDefaultPreferences(p: Preferences): boolean {
  return (
    p.language === DEFAULT_PREFERENCES.language &&
    p.tone === DEFAULT_PREFERENCES.tone &&
    p.structure === DEFAULT_PREFERENCES.structure &&
    p.emoji === DEFAULT_PREFERENCES.emoji &&
    p.notes.trim() === ""
  );
}

/**
 * Merge a per-conversation override over the user's global default. Conversation
 * wins field-by-field; `notes` concatenate (default first, then conversation) so
 * a conversation can add to — not silently erase — the global note.
 */
export function mergePreferences(base: Preferences, override: Preferences | null): Preferences {
  if (!override) return base;
  const notes = [base.notes.trim(), override.notes.trim()].filter(Boolean).join("\n");
  return {
    language: override.language !== "auto" ? override.language : base.language,
    tone: override.tone,
    structure: override.structure,
    emoji: override.emoji,
    notes,
  };
}
