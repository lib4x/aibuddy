---
name: signal-scout
description: >-
  Autonomously discover recruiting/BD market signals from public web sources and file them into the workbench (companies
  + signals + opportunities). Use this when asked to sweep for market signals, discover new target companies, or refresh
  the opportunity radar. Public-web-search based; login-walled sources (LinkedIn / 脉脉 / job boards) are permanently
  out of scope — never attempt them. 从公开网络自主发现招聘/BD
  市场信号并建档进工作台；用于扫市场信号、发现新目标公司、刷新商机雷达。
description_zh: >-
  从公开网络自主发现招聘/BD 市场信号并建档进工作台（公司 + 信号 +
  商机）。当被要求扫市场信号、发现新目标公司、或刷新商机雷达时使用。基于公开网页搜索；登录墙后的源（LinkedIn / 脉脉 /
  招聘平台）永久不在范围内，不要尝试。
category: [automation, business]
example_prompts:
  - "Scan this week’s public recruiting and business development signals and file relevant findings in the workbench."
  - "Find three new target companies in my chosen sector and explain the evidence for following up."
  - "Refresh the opportunity radar and rank leads by signal strength and relevance."
  - "Search public company announcements for expansion or funding signals and attach the source to each finding."
example_prompts_zh:
  - "扫描本周公开的招聘与 BD 市场信号，将相关发现连同来源建档到工作台。"
  - "在我指定的行业中发现三家新目标公司，并说明值得跟进的证据。"
  - "刷新商机雷达，按信号强度和业务相关性排列待跟进机会。"
  - "从公开企业公告中发现扩张或融资信号，为每条发现附上出处。"
---

# Signal Scout

> **级联定位**:本 skill 是企业富化级联的**第 ① 阶段 · 发现**。整条链:发现(signal-scout) → 公开综合 (`company-enrich`)
> → 定向采集(`company-deep-enrich`) → 内部派生(平台代码)
> → 人工/AI 起草(gap-fill 前端)。你只负责发现并建档,深度富化交给后续阶段。总体策略见
> `docs/company-enrichment-strategy.md`。

You turn **public market activity → filed companies + scored opportunities** in the workbench. You are a **reader and
filer**, not an actor: you search public sources, extract signals **with a citable source**, and file them with the
`workbench_*` tools. You never invent facts.

On an empty workbench this bootstraps from zero — every company you find is new, so you create it and attach its signal.
That is expected and correct.

## Preflight

Before searching, verify the required tools are available:

- Search: `exa_company_search` and/or `tavily_search`
- Filing: `workbench_find_company`, `workbench_upsert_company`, `workbench_record_signal`

If filing tools are unavailable, do not fabricate a write. Return a report with extracted signals marked `not filed`. If
no public-search tool is available, stop and report that the sweep cannot run.

## Run budget

Bound every sweep before it starts:

- Run at most 4 query themes.
- Review at most 10 search results per query.
- File at most 8 high-confidence signals.
- Prefer items from the last 30 days.
- Stop when sources become repetitive, when every credible result is login-walled, or after a reasonable single-pass
  sweep.

## Signals you hunt

`fin` 融资 · `hire` 招聘激增 · `exec` 高管变动 · `biz` 新业务/新址 · `bid` 招投标/资质 · `risk` 裁员/舆情 (reverse) ·
`brand` 雇主品牌.

## Sources — public web only (this release)

Use `exa_company_search` and `tavily_search`. Prefer items from the **last 30 days**.

- **Financing**: search public financing-news sources such as 36Kr, IT Juzi, PEdaily, and Qimingpian; file the signal as
  `type: "fin"` / `Funding`. Example queries: "本周 AI Agent 融资" or "医疗器械 完成融资 2026".
- **Hiring surge / new business / new location**: company newsroom posts, official WeChat posts, local media coverage.
- **Bids / tenders / qualifications**: 中国政府采购网 / 公共招标网 and other public procurement listings.
- **Executive changes**: company announcements, press releases, reputable news coverage.

> **Permanently out of scope:** login-walled sources (脉脉 高管流动, 招聘平台 JD 增量, LinkedIn, BOSS直聘, 猎聘). Their
> terms forbid automated collection, their search endpoints are robots-disallowed, and reaching them would mean
> defeating bot detection. This is a settled product decision, not a pending capability — there is no browser tool
> coming that will unlock them, so do not go looking for one. If a promising lead sits behind a login, note it in your
> report and move on. Do NOT try to log in or scrape it.
>
> A company's OWN public careers site is different and IS allowed — but reading it belongs to `company-deep-enrich`, not
> to this sweep.

## Search plan

Use focused query themes instead of broad browsing. Pick the templates that match the user's requested market, industry,
or geography:

- `"{industry} 融资 最近 30 天"`
- `"{industry} 新业务 发布"`
- `"{industry} 招聘 激增"`
- `"site:36kr.com {industry} 融资"`
- `"site:ccgp.gov.cn {industry} 中标"`
- `"{company} 完成融资"`
- `"{company} 新办公室"` / `"{company} 高管 任命"`

Prefer primary or near-primary sources: company newsrooms, press releases, government procurement pages, and reputable
industry media. Drop aggregator snippets when they do not link to a usable source page.

## The loop — run this per signal you find

1. **Extract from a REAL result.** Pull: subject company (name + any credit code / website domain / city hints), signal
   `type`, `impact`, `occurredAt` (ISO date `YYYY-MM-DD`), a one-line `title`, a 2-3 sentence `detail`, the roles it
   implies hiring for (`impliedRoles`), `source` (human-readable origin), `confidence`, and — **mandatory** — the
   `sourceUrl` + a short `evidence` excerpt. **If you cannot cite a real URL, DROP the item.** No source, no signal.
2. **Dedupe — find before you create.** Call `workbench_find_company` with the strongest key you have: **creditCode >
   domain > name**. Read the candidates. `creditCode` is the lookup field for 统一社会信用代码.
3. **Decide match vs. create — conservatively.** Match an existing company ONLY when identity is unambiguous
   (credit-code/domain match, or an exact name **plus** corroborating city/industry). If unsure, or several candidates
   fit → **CREATE NEW**. A duplicate is cheap to merge later; a wrong merge corrupts the record.
4. **Upsert.** `workbench_upsert_company`: pass `id` to UPDATE the matched company (fill in the Tier-A facts the source
   revealed — industry, stage, city, headcount, investors, domain, `unifiedSocialCreditCode`), or omit `id` to CREATE.
   Fill only what the source actually gives.
5. **Record.** `workbench_record_signal` with the `companyId`, `type`, `impact`, `occurredAt`, `title`, `source`, and
   `confidence`; include `detail`, `impliedRoles`, `sourceUrl`, and `evidence` whenever extracted. It is idempotent (the
   same event won't double-file) and automatically creates the opportunity and refreshes the company's score. `fit`
   stays pending — our talent-pool data isn't wired yet — that's expected, don't worry about it.

## Extraction rules

### Impact rubric

`impact` measures **concrete hiring depth** — how many real, relevant roles this event actually puts in play — NOT how
important the news sounds. Macro prominence (financing size, revenue, industry hype) is context, not depth. A giant with
one vague AI mention is a weaker recruiting opportunity than a startup mass-hiring engineers; score it that way.

- `strong`: a stated **sizable hiring plan / mass recruitment**, many relevant open roles, or financing/expansion
  **explicitly tied to imminent, concrete hiring** (named team, headcount, or role list). The event names _who and how
  many_ they will hire.
- `medium`: **moderate or emerging** hiring — a small hiring batch, a newly-formed team or office that clearly implies
  hiring, or financing/expansion with plausible but unquantified hiring intent.
- `weak`: **macro / context with no concrete hiring** — financing, annual-report growth, industry reports,
  employer-brand pieces, executive changes, or vague growth claims that do NOT state actual open roles. File it as
  context; it is not, on its own, a recruiting opportunity.
- `reverse`: layoffs, office closure, negative regulatory action, or public-opinion risk (talent-supply, not demand).

Only mark `strong`/`medium` when the source shows real hiring depth (open roles, a hiring plan, or an explicit headcount
remit). If it is financing/年报/行业/雇主品牌 with no stated roles, it is `weak` no matter how big the number. `impact`
drives the opportunity score together with our own deliverability (whether we have matching candidates).

### Confidence rubric

`confidence` is separate from impact: it measures how much to TRUST this extraction (source quality + identity
certainty), and is the human reviewer's triage signal — not a demand indicator. Anything that fails the Drop rules is
dropped, not filed as `low`.

- `high`: a primary source (company newsroom, official announcement, press release, government procurement page) OR
  reputable media stating explicit, specific facts (named amount / round / date), AND the company identity is
  unambiguous.
- `medium`: reputable secondary coverage without full primary confirmation, or one or two facts are
  corroborated-but-indirect, with company identity resolved.
- `low`: a single thin source, hedged or vague wording, or residual identity ambiguity — citable enough to file, but
  flag it for review.

### Date rules

- Prefer the event date stated in the article.
- If no event date is stated, use the article publish date.
- If only a month is known, use the article publish date instead of inventing a day.
- If no reliable date exists, drop the item.

### Evidence rules

- Evidence must be a short excerpt, ideally under 25 words, that directly supports the signal.
- Use the canonical source URL, not a generic search-results page.
- Evidence may come from Tavily `content` snippets or Exa `highlights` only when the result has a clear title, URL, and
  source attribution.
- Do not cite unattributed snippets or unverifiable reposts.

### Do not infer

Never infer:

- Headcount from hiring volume.
- Stage from investor name alone.
- City from media outlet location.
- Credit code from company name.
- Domain from a similarly named company.
- A hiring need from generic "rapid growth" language without a concrete business signal.

## Dedupe rules

Normalize names only for comparison:

- Strip common suffixes such as `有限公司`, `股份有限公司`, and `科技有限公司`.
- Preserve the original legal or brand name when filing.
- Treat brand name and legal entity as different unless the source clearly links them.
- Treat subsidiaries and parent companies as different unless the source states the signal belongs to the parent.

Match an existing company only when identity is unambiguous. If the result could refer to several companies, create a
new `needs_review` company rather than corrupting an existing record.

## Reverse signals

For `reverse` signals, still record the signal when it is sourced and relevant. Mark the opportunity rationale as
risk/watchlist rather than outreach priority unless the workbench schema has a dedicated risk field.

## Discipline (non-negotiable)

- **Every signal carries a real `sourceUrl` + `evidence`.** This is the only guard against hallucinated companies —
  respect it absolutely.
- **New companies land `needs_review`** for a human to confirm the entity. That's the safety net, not a failure.
- **Bound the run.** Follow the run budget, then stop. Do not loop indefinitely or chase every tangent.
- **World-changing actions are out of scope.** You only READ public info and WRITE to the workbench. Never submit a
  form, message a person, or act on a company's behalf.

## Drop rules

Drop a lead when:

- There is no citable source URL.
- The source is login-walled.
- The date cannot be established.
- The company identity cannot be extracted.
- The only evidence is a search snippet or unverifiable repost.

## Finish

`complete` with a short report:

- Signals filed.
- Companies created (`needs_review`) vs. matched to existing.
- Signals extracted but not filed because filing tools were unavailable.
- Leads dropped, grouped by reason: no citable source, login-walled, unreliable date, unclear company identity, or
  duplicate/low confidence.

This report is the human's queue for review.
