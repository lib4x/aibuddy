/**
 * Split a job posting's `description` into short skill chips when it is a
 * separator-delimited tag list ("AI 中台 · Agent 运行时 · RAG · MCP"). A prose
 * description collapses to <2 short tokens and yields `[]`, so the caller falls
 * back to rendering the raw prose. Callers cap the count themselves (the list
 * card shows a few; the detail shows all).
 *
 * Shared by the career AND workbench job views — the JD is the same entity, only
 * the right-hand analysis differs (career = resume match, workbench = delivery).
 */
export function parseSkillTags(description?: string | null): string[] {
  if (!description) return [];
  const parts = description
    .split(/[·/、|,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];
  return parts.filter((p) => p.length <= 14);
}
