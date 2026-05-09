import type { BoardTemplate } from "../../types/kanban";

/**
 * HR / Executive Search — Candidate Pipeline.
 *
 * One board = one search engagement. Board NAME = engagement name (e.g.,
 * "VP Engineering — ACME Corp"). v1 has no separate Engagement entity;
 * the board IS the engagement.
 *
 * Status values follow the headhunter workflow described in
 * `skills/hr-talent-mapping/SKILL.md` (Steps 4–5):
 *   identified → first_touch → evaluated → submitted →
 *   interviewing → offered → placed | declined
 *
 * `seniority` and `intent` use a HIGH/MEDIUM/LOW badge — the unified
 * confidence/evaluation schema shared by both HR skills.
 */
export const HR_CANDIDATE_PIPELINE_TEMPLATE: BoardTemplate = {
  key: "hr.candidate_pipeline",
  defaultName: "Candidate Pipeline",
  description: "Track candidates through an executive search engagement (intake → mapping → submission → close).",
  columnFieldKey: "status",
  fields: [
    {
      key: "status",
      label: "Status",
      type: "single_select",
      options: [
        { value: "identified", label: "Identified" },
        { value: "first_touch", label: "1st Touch" },
        { value: "evaluated", label: "Evaluated" },
        { value: "submitted", label: "Submitted" },
        { value: "interviewing", label: "Interviewing" },
        { value: "offered", label: "Offered" },
        { value: "placed", label: "Placed" },
        { value: "declined", label: "Declined" },
      ],
    },
    { key: "current_company", label: "Current Company", type: "text", maxLen: 120 },
    { key: "current_title", label: "Current Title", type: "text", maxLen: 120 },
    {
      key: "seniority",
      label: "Seniority",
      type: "badge",
      options: [
        { value: "high", label: "HIGH", color: "success" },
        { value: "medium", label: "MEDIUM", color: "warning" },
        { value: "low", label: "LOW", color: "muted" },
      ],
    },
    {
      key: "intent",
      label: "Intent",
      type: "badge",
      options: [
        { value: "high", label: "HIGH", color: "success" },
        { value: "medium", label: "MEDIUM", color: "warning" },
        { value: "low", label: "LOW", color: "muted" },
      ],
    },
    { key: "is_honeybee", label: "Honeybee", type: "checkbox" },
    // last_call records when the recruiter spoke with the candidate — by definition
    // can't be in the future. `maxDate: "today"` blocks future dates in the calendar
    // (UI) and rejects them at write time (service validation).
    { key: "last_call", label: "Last Call", type: "date", maxDate: "today" },
  ],
};
