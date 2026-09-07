# Stage: Official careers-site research

Use the company's own public careers site or official ATS pages to complete deep dossier fields that general search
cannot reliably index. These sources are public, require no login, and are the most authoritative evidence of what the
company is currently hiring for. Read and file only; never invent data or take real-world action.

## Eligibility

Read `sectionStatus` and the existing fields from the snapshot or `workbench_get_company`. Prioritize empty fields in
`org` or `hiring` sections marked `public_exhausted`. Preserve populated fields regardless of section status. A
`pending` section has not completed the public-web stage, so route it there first unless the user explicitly requested
careers-site research. If no eligible empty field remains, explain that there is nothing to collect in this stage and
offer the next action.

## Find an official hiring source

1. Try `{domain}/careers`, `{domain}/jobs`, `careers.{domain}`, and `jobs.{domain}`. Search for the company name plus
   “official careers” when necessary. Common ATS hosts include `app.mokahr.com`, `{tenant}.jobs.feishu.cn`,
   `boards-api.greenhouse.io/v1/boards/{tenant}/jobs`, and `api.lever.co/v0/postings/{tenant}`.
2. Read and obey `robots.txt` before requesting the relevant paths. Stop on a disallow rule, HTTP 403 or 429, or a
   CAPTCHA. Report the limitation instead of bypassing it.
3. Prefer a documented or directly observed JSON endpoint over an empty SPA shell. Many careers sites load job data
   through XHR, such as `careers.tencent.com/tencentcareer/api/post/Query`. If only an empty shell is available and no
   endpoint can be directly identified, treat the source as unavailable rather than guessing.
4. Make only a small number of read-only requests to the official company domain or an ATS host explicitly linked by it.
   Do not enumerate endpoints, reverse-engineer obfuscated bundles, bypass anti-bot controls, or repeatedly retry a
   failing source. If the runtime cannot make read-only HTTP requests, report the source as unreachable.

## Field-level support

- `hiring.hiringRhythm`: supported. Bucket posting or update dates into recent periods.
- `hiring.roleAging`: supported. Compute `days` from the posting date and derive `status` from how long the role has
  remained open.
- `hiring.salaryBands`: usually unsupported. Use the gap-fill stage.
- `org.departments`: supported. Aggregate the site's own department, function, or business-group labels as a hiring-view
  distribution.
- `org.headcountTrend`, `org.inflow`, `org.outflow`, and `org.tenure`: not reliably supported. Use the gap-fill stage.
- `reputation.reviews` and `reputation.risks`: not reliably supported. Use the gap-fill stage.

## Persist supported fields

Call `workbench_save_dossier_section` without `companyId`. Provide `section`, only arrays that are both directly
supported and currently empty, and one `evidence` string naming the source, for example “Tencent Careers API:
api/post/Query.” Saving marks the section `confirmed`; field values still determine whether the section is complete.

- `departments` is a distribution of open roles by the careers site's taxonomy, not total company headcount. State that
  limitation in `evidence`.
- If collection fails because of robots rules, an inaccessible endpoint, an empty shell, or no discoverable official
  source, do not write placeholder data. Preserve the current state and identify the field as requiring manual input. A
  partial result is valid and is not a failure.

## Boundaries

Never use login-walled sources such as LinkedIn, Maimai, BOSS Zhipin, Liepin, or Kanzhun. Do not attempt to log in or
find a browser tool to bypass them. Obey `robots.txt` for every host, stop retrying persistent failures, and never
collect data for a different company.

## Finish the turn

Call `suggest_actions` with next steps such as “Add salary data manually,” “Add employee reputation manually,” or
“Re-synthesize the opportunity insight.” Then end the turn.
