# Stage: Unsupported-field handling

Some fields have no reliable source on the public web or official careers site. Never fill them with plausible-looking
guesses. Handle salary drafts separately from fields that require manual input.

## Salary bands: draft, then obtain confirmation

Derive a salary draft only when `workbench_list_jobs` returns real stored jobs for the scoped company and at least some
of those jobs include salary ranges.

1. Call `workbench_list_jobs` to read the company's open jobs and their available salary ranges.
2. Group comparable jobs by level and draft `salaryBands` with `band`, `low`, and `high`.
3. Show the user the sample size, grouping method, and draft. Do not save it in the same turn.
4. Offer “Confirm salary draft” through `suggest_actions`.
5. After the user explicitly confirms, call `workbench_save_dossier_section` with `section="hiring"` and only
   `salaryBands`. Set `evidence` to a statement such as “Derived from N stored open jobs with salary data; confirmed by
   the user.” Existing hiring fields must remain unchanged.
6. If no stored job includes salary data, or `workbench_list_jobs` is unavailable, keep the field empty and offer manual
   input.

## Fields that require manual input

Keep `reviews`, `headcountTrend`, `tenure`, and reporting or decision-chain fields empty when no reachable source
supports them. Offer a manual-entry action through `suggest_actions`. Write `risks` only when verifiable public
reporting directly supports them; do not turn a general negative assessment into a factual risk record.

The platform derives `inflow` and `outflow` from resume data. Do not author those fields in this conversation. Salary is
different: the agent may draft it from stored jobs, but must not save it without explicit user confirmation.

## Login-walled sources

Potential sources for reviews or risks, such as Maimai or Kanzhun, may be login-walled and are permanently out of scope.
If the only potential source is login-walled, treat the field as manual input. Do not seek another tool to bypass the
restriction.

## Finish the turn

Call `suggest_actions` with an appropriate next step, such as “Confirm salary draft” or “Enter X manually.” Set
`disabled` and `reason` when a prerequisite is missing, then end the turn.
