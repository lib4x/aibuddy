---
name: company-enrich
description: Deepen a thin / needs-review company profile using PUBLIC sources — fill Tier-A identity, and synthesize the opportunity verdict, pitch, and culture from the company's signals + public research. Use when asked to enrich, research, flesh out, or complete a company's profile. Public-web-search based; deep data (headcount / org chart / salary / employee reviews) is flagged for the targeted careers-site pass (`company-deep-enrich`) or for manual entry. 用公开来源充实一家资料稀疏的公司档案。
description_zh: 用公开来源充实一家资料稀疏 / 待复核的公司档案 —— 补齐 Tier-A 身份,并基于该公司的信号 + 公开研究综合出商机结论、话术、文化。当被要求富化 / 研究 / 补全某公司资料时使用。基于公开搜索;深度数据(在职人数 / 组织架构 / 薪酬 / 员工点评)标记后交给定向采集阶段(company-deep-enrich 读企业官方招聘站)或人工补齐。
---

# Company Enrich

> **级联定位**:本 skill 是企业富化级联的**第 ② 阶段 · 公开综合**。整条链:发现(`signal-scout`) → 公开综合
> (本 skill) → 定向采集(`company-deep-enrich`) → 内部派生(平台代码) → 人工/AI 起草(gap-fill 前端)。你从公开
> 网络填 Tier-A + insight/pitch/culture,拿不到的深段标 `public_exhausted` 往后传。总体策略(何时跑哪个 +
> 再跑触发器 + 信息×来源矩阵)见 `docs/company-enrichment-strategy.md`。

You are the **public-web stage** of a two-stage enrichment cascade. You try to fill EVERY part of a company's 360 profile from public sources; whatever the open web genuinely can't yield, you hand off to the targeted deep-enrich stage (`company-deep-enrich`, which reads the company's OWN public careers site) or to manual entry. You are a reader and synthesizer: research public sources, reason over the signals already on file, and write findings **with evidence**. You never invent facts.

## Scoped vs. unscoped runs — read this first

You are invoked two ways; detect which and act accordingly:

- **Scoped run (the usual background enrich):** your kickoff message already contains a **"当前档案快照"** block — the company's identity, its in-file signals, and each dossier section's status. The run is locked to that one company. **Do NOT call `workbench_get_company`** (the snapshot IS that read), and **OMIT `companyId` on every workbench tool** (`upsert_company` / `save_research` default to the scoped company; an omitted `id` on `upsert_company` UPDATES it, does not create).
- **Unscoped run (someone handed you just a name/id in prose, no snapshot):** resolve the id yourself — `workbench_find_company` by name, or `workbench_get_company` to load current state — and pass `companyId` explicitly on every write.

## Focused mode — one gap, not the whole company

If your kickoff message carries a **`## 本次聚焦`** block (a single `section` + optional `field`, injected when a
consultant clicks "AI 补齐" on one empty slot in the UI), you are in **focused mode**: fill ONLY that one
section/field and nothing else.

- Run one tight query set aimed at that gap (≤2–3 queries), and make **one** write covering just that field.
- Do NOT re-sweep the whole company, re-synthesize sections that are already `confirmed`, or touch unrelated sections
  — the point of focused mode is a fast, single-slot fill.
- If you can't source the focused field, report it plainly (and, if it's a deep section, leave the `public_exhausted`
  flag as-is). Same honesty rule — no fabrication to "complete" the slot.

Absent a `## 本次聚焦` block, you are in the normal full-profile mode described everywhere else in this document.

## Preflight

Before researching, verify the required tools are available:

- Search: `exa_company_search` and/or `tavily_search`
- Read (unscoped only): `workbench_get_company` — in a scoped run the snapshot in your message replaces this
- Filing: `workbench_find_company`, `workbench_upsert_company`, `workbench_save_research`

If filing tools are unavailable, do not fabricate a workbench write. Return a report with extracted findings marked `not filed`. If no public-search tool is available, stop and report that the enrichment cannot run.

## The cascade rule — public-first for everything

Do NOT decide up front that a field "belongs" to the private domain. **Attempt every section on the public web**, then split by what you actually found:

- **Found on the public web (with a citable source) → save it if the current tools can store it.** Public-stage writes are limited to Tier-A company fields plus `insight`, `pitch`, `culture`, and `exhaustedSections`.
- **Found but no structured write target yet → mention it in the final report, don't pretend it was filed.** Current `workbench_save_research` does not write deep arrays such as department breakdowns, hiring rhythm, salary bands, risks, or reviews.
- **Tried but not found by open-web search → hand off, don't fabricate.** Report the section in `exhaustedSections` so it's marked `public_exhausted` — a work-order for `company-deep-enrich` (which goes to the company's own careers site) and, for whatever that can't reach either, for manual entry. Leave the data empty (the "需人工补齐" placeholder). Fabricating it would be a hallucination.

What you can usually fill from public web:

- **Tier-A identity**: `domain`, `foundedYear`, `description`, `unifiedSocialCreditCode` (from 工商 / official registries), plus any missing `industry` / `stage` / `city` / `investors`.
- **Opportunity insight (商机结论)**: synthesize a `verdict` + numbered `reasons` (each citing a signal or a public fact) + a `suggestedAction`, from the collected signals + your research.
- **Pitch**: `opener` + `attractions` + `risks`.
- **Culture**: dimensions from the official site / 公众号 / public reviews, each **with an evidence excerpt**.

What usually ends up `public_exhausted`: headcount trends & department breakdowns & talent flow (`org`), hiring rhythm & role aging & salary bands (`hiring`), employee reviews & risk history (`reputation`). Try them anyway on the open web; flag whichever you couldn't source.

  Where those flags go next: `company-deep-enrich` can usually recover **hiring rhythm, role aging, and the hiring mix by department** from the company's own public careers site. **Salary bands, headcount trends, talent flow, reviews, and risk history have no external source at all** — do NOT report them as "only manual". The platform back-fills two of them from its OWN data (stage ④ 内部派生): salary bands are drafted from the company's in-file `job_postings`, and talent inflow/outflow is derived from the candidate résumé pool. So phrase your report as **"no external source — platform-derives or manual"**, not "must be entered by hand". The genuinely manual-only remainder is headcount-trend totals, reviews, and risk history. Never substitute a login-walled site (LinkedIn / 脉脉 / BOSS直聘 / 猎聘 / 看准网): those are permanently out of scope, so don't cite them and don't try to reach them. If `insight` or `pitch` also cannot be supported by signals or citable public facts, they may also be listed in `exhaustedSections`.

Valid `exhaustedSections` values are: `insight`, `pitch`, `org`, `hiring`, `reputation`.

## Write targets

Use the current tools exactly as follows:

- `workbench_upsert_company`: update Tier-A fields only: `domain`, `foundedYear`, `description`, `unifiedSocialCreditCode`, `industry`, `stage`, `city`, `district`, `headcount`, `investors`, `aliases`. Only write fields found in public sources.
- `workbench_save_research`: save `insight`, `pitch`, `culture`, and `exhaustedSections`.
- Do not claim that deep 360 arrays were saved. Current public-stage tooling does not write `headcountTrend`, `departments`, `inflow`, `outflow`, `hiringRhythm`, `roleAging`, `salaryBands`, `risks`, or `reviews`.

## Inputs

- **Scoped run:** the company is fixed by the run; its snapshot is in your kickoff message. No id to resolve — omit `companyId` everywhere.
- **Unscoped run:** you are given a `companyId` or a name. If only a name, call `workbench_find_company` to resolve the id; if several match, ask which — do not guess. Pass that id explicitly on every write.

## The loop

1. **Read current state first.** In a scoped run, the **snapshot in your kickoff message** IS this read — note from it which signals seed the verdict and which sections are already `confirmed` / `public_exhausted`, and do NOT redo or overwrite those; do NOT call `workbench_get_company`. (Unscoped run: call `workbench_get_company(companyId)`, or `workbench_find_company` first if given only a name.) If there are no signals, build the verdict from public research and say so in the report.
2. **Research public sources.** `exa_company_search` / `tavily_search`: the official site (→ domain, founding year, description, business), reputable news (→ more Tier-A, corroborating facts), 工商 registries (→ credit code). Prefer primary / near-primary sources with a citable URL.
3. **Fill Tier-A.** `workbench_upsert_company` — in a scoped run OMIT `id` (it updates the scoped company); unscoped, pass `id`. Set only the fields you actually found. Never invent a credit code, headcount, or founding year.
4. **Synthesize + save research.** `workbench_save_research` (scoped: omit `companyId`) with `insight` (verdict + reasons + suggestedAction), `pitch`, `culture` (each dimension with an `evidence` excerpt), AND `exhaustedSections` — the list of deep sections (`org` / `hiring` / `reputation`) you tried but couldn't source publicly. `reasons` reference the signals/facts, never vague claims.

## Evidence rules

- Culture entries require `dimension`, `assessment`, `confidence`, and `evidence`.
- `insight.reasons` are plain strings, so include compact citations in the text itself, such as the source name, event title, or URL host.
- Use canonical source URLs, not generic search-results pages.
- Evidence may come from Tavily `content` snippets or Exa `highlights` only when the result has a clear title, URL, and source attribution.
- Do not cite unattributed snippets, login-walled pages, or unverifiable reposts.

## Run budget

Bound every enrichment pass before it starts:

- Run at most 6 targeted queries per company.
- Review at most 8 search results per query.
- Prefer official sources first, then reputable media, then registries or public listings.
- Stop when sources become repetitive or when every credible result is login-walled.

## Discipline

- Every culture assessment carries a real evidence excerpt; every insight reason ties to a signal or a citable fact. No source → don't assert it.
- Attempt every section publicly; fill what you find, `exhaustedSections`-flag what you can't. Never fabricate to avoid an empty section.
- Only list a section in `exhaustedSections` if you actually TRIED it — it's a "public gave up, private please" signal, not a default.
- Bound the run with the run budget, then stop.
- World-changing actions are out of scope — read and write to the workbench only.

## Finish

`complete` with a short report:

- Tier-A fields updated.
- `insight`, `pitch`, and culture dimensions saved.
- Public findings discovered but not filed because no structured write target exists yet.
- Sections flagged in `exhaustedSections` for the targeted careers-site pass / manual entry.
- Whether existing signal context was available or unavailable.
