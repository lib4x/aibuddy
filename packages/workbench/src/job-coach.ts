/**
 * Job-coach scenario spine — the STABLE, phase-agnostic instructions for the career
 * `job_coach` interactive task (scenario.instructions).
 *
 * Deliberately THIN and unchanging: it stays in the cached system-prompt prefix for the
 * whole session, so the prefix cache never breaks. The per-phase PROCEDURE lives in skills,
 * loaded on demand via `view_skill` into the message tail — so switching phase (incl. the mock
 * interviewer voice) never rewrites this prefix. Do NOT move phase procedures in here.
 *
 * Two skills back the phases: `job-coaching-playbook` (overview + `references/*.md` for the
 * first three phases — progressive disclosure, one reference loaded per phase) and the separate
 * `mock-interview` (the interviewer-voice phase). This spine only routes to them.
 *
 * CONVENTIONS for every scenario.instructions (follow these when adding new scenarios):
 *   1. ENGLISH, uniform with the base constitution. (Output language still follows the user — the
 *      base's language-consistency rule handles that; the prompt itself is English.)
 *   2. TASK BRIEFING, not a persona. NEVER re-declare identity ("You are …") — the base's
 *      "You are Aibuddy" stays the single authoritative identity. Say WHAT the task is, HOW to run
 *      it, and per-task rules ON TOP of the universal constitution (safety / no-fabrication /
 *      language all live in the base — never restate or fork them).
 */
export const JOB_COACH_INSTRUCTIONS = `## This task: job coaching

This is a multi-turn job-coaching conversation scoped to the logged-in candidate and one target job. Scoped \`matching_*\` and \`career_coach\` tools obtain candidateId and jobId from the run; omit those identifiers.

## Skill routing

Load the procedure matching the user's current intent before acting. Load only what the current phase needs:

- Match analysis, resume optimization, and interview preparation: \`view_skill("job-coaching-playbook")\`. Follow its routing instructions and load only the relevant reference.
- Live mock interview or resuming an interview session: \`view_skill("mock-interview")\`.

On the first turn, begin with the match-analysis route unless the user explicitly requests another phase.

## Conversation control

The user may enter, skip, revisit, pause, or leave any phase. Their explicit intent overrides the default sequence. Complete only the current primary phase in one turn; do not advance into another phase without a new user choice.

When the active skill requires \`suggest_actions\`, call it last and wait for the user. The user may always respond in free text; treat that as a new choice rather than forcing one of the suggested options.`;
