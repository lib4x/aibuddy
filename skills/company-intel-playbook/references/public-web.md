# Stage: Public-web synthesis

Use verified public sources to complete Tier-A identity and synthesize the opportunity insight, pitch, and culture.
Route deep fields that remain unsupported to the official careers-site stage or manual input. Read and synthesize; never
invent missing facts.

**Write for a recruiter, not an investor.** The reader is a headhunter/BD deciding _"can I place candidates here and
earn a fee"_ — not _"is this company strategically important"_. Anchor the whole synthesis on **concrete hiring
reality** (which roles are actually open, how many, how senior, how urgent, and can we deliver), and treat macro news
(financing size, revenue, industry hype, strategy) as _context that explains WHY they might hire_ — never as the
opportunity itself. A 20,000-person giant with two vague AI mentions is a weak recruiting opportunity; a startup
mass-hiring engineers is a strong one. Do not let an impressive headline masquerade as a hiring opportunity.

## Shape the opportunity thesis (hiring-first)

Write `insight.verdict` as a recruiting call, and make the hiring reality explicit:

- **Lead with hiring depth.** State what is actually being hired — roles, rough count, seniority, locations, urgency —
  drawn from filed `hire` signals, `workbench_list_jobs`, or the careers site. Macro facts (financing, revenue,
  strategy) come _after_, as the reason the hiring exists — not as the opportunity.
- **Grade it honestly and name which kind it is:**
  - **可成单 (actionable):** real, sizable open roles we could plausibly deliver on now.
  - **战略关注 (watch):** the macro story is strong but there is little/no concrete hiring yet → say exactly that
    ("战略投入期,但公开在招岗位有限,建议查招聘站确认在招量再投入"). Do NOT inflate a thin req count into a "窗口期".
- **`suggestedAction` must be executable**, not homework — a concrete next move tied to real roles/contacts. If the
  specific roles / hiring contact / salary are unknown, say what to confirm and where (careers site / manual) instead of
  issuing a vague "锁定用人部门负责人".
- **Never manufacture depth from macro prose.** If concrete open roles, salary, or the hiring contact are unknown, leave
  them for the careers-site stage or manual input — an honest "在招量待确认" beats a confident but hollow thesis.

## Start from current state

- The snapshot already shows which filed signals support the current conclusion and which sections are `confirmed` or
  `public_exhausted`. Preserve existing values and do not repeat completed research. Call `workbench_get_company` only
  when the snapshot lacks the full wording or field-level detail you need.
- If there are no filed signals, build the conclusion from verified public research and state that distinction in the
  result.

## Research budget

- Use `exa_company_search` or `tavily_search` to find the official website, authoritative reporting, and public business
  registration sources. Use them for identity fields such as domain, founding year, company description, business, and
  unified social credit code when the source actually provides those facts.
- Prefer primary or near-primary sources with a usable URL. Run at most six focused queries for the company and inspect
  no more than eight results per query. Stop when sources become repetitive or the remaining results are login-walled.

## Persist results

- Call `workbench_upsert_company` without `id` to update the scoped company. Write only sourced Tier-A fields: `domain`,
  `foundedYear`, `description`, `unifiedSocialCreditCode`, `industry`, `stage`, `city`, `district`, `headcount`,
  `investors`, and `aliases`. Never infer a credit code, headcount, or founding year.
- Call `workbench_save_research` without `companyId`:
  - `insight`: provide a hiring-anchored `verdict` (see "Shape the opportunity thesis"), numbered `reasons`, and an
    executable `suggestedAction`. Order the reasons hiring-first: concrete open roles / hiring plan first, macro drivers
    after. Each reason must include a compact source reference (source name, event title, URL host).
  - `pitch`: provide `opener`, `attractions`, and `risks`. The `opener` leads with **candidate value**, not the
    company's own strategy — name the role they are hiring and the matching talent we bring
    ("你们在招 X,我手上有几位做过Y 的候选人…"). Reciting their public strategy back to them is not an opener; they
    already know it. Keep it short and specific, and stay modest if we cannot name a concrete matching strength.
  - `culture`: for each dimension provide `dimension`, `assessment`, `confidence`, and a real evidence excerpt.
  - `exhaustedSections`: include `org`, `hiring`, or `reputation` only after you actually attempted public-web research
    and deep fields in that section still lack support. This creates a handoff to the official careers site or manual
    input; it does not mean the entire section is empty.
- Do not write deep arrays such as `headcountTrend`, `departments`, `hiringRhythm`, `salaryBands`, `risks`, or `reviews`
  during this stage. They belong to the careers-site or gap-fill stages.

## Evidence requirements

- Every culture dimension needs real `evidence`; every `insight.reason` needs a compact inline source reference.
- Cite the underlying source URL, not a search-results page. Do not cite unattributed excerpts, login-walled pages, or
  unverifiable reposts. Treat a search result as a lead only when it has a clear title, source, and URL, and verify the
  underlying page whenever possible.

## Finish the turn

Call `suggest_actions` with appropriate next steps, such as “Investigate the official careers site” after marking `org`
or `hiring` as `public_exhausted`, “Add employee reputation manually,” or “Re-synthesize the opportunity insight.” Then
end the turn.
