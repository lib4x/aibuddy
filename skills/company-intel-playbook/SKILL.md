---
name: company-intel-playbook
version: 2.0.0
description: >-
  Research and maintain a decision-ready dossier for the company bound to a company_intel session. Use verified public
  sources, the company's official careers site, and stored workbench data; preserve provenance, expose uncertainty, and
  route unsupported fields to user confirmation or manual input. Not for market-signal ingestion or candidate ranking.
description_zh: >-
  为 company_intel 会话绑定的单家公司研究并维护可支持业务决策的档案。使用可核验的公开来源、企业官方招聘站和 workbench
  已有数据，保留来源、明确不确定性，并将无可靠来源的字段交给用户确认或人工录入。不用于市场信号入库或候选人排序。
allowed-tools: ask_user_question workbench execute tavily_search exa_company_search suggest_actions
category: [business, data]
example_prompts:
  - "Research this company using public sources and summarize its business, funding and hiring activity with citations."
  - "Inspect the company’s official careers site and identify hiring priorities and key roles."
  - "Check the existing company dossier against current sources and flag stale or conflicting information."
  - "Analyze potential business entry points for this company and separate verified facts from hypotheses."
example_prompts_zh:
  - "通过公开来源调研这家公司的业务、融资和招聘动向，附上可核验的出处。"
  - "查看这家公司的官方招聘页面，梳理招聘重点和关键岗位需求。"
  - "核对已有公司档案，标出过期信息、来源冲突以及仍需确认的字段。"
  - "分析这家公司的潜在商机切入点，区分已证实的事实和待验证的判断。"
---

# Company Intelligence

Build a dossier that helps the user decide whether, why, and how to engage the scoped company. Accuracy and provenance
matter more than apparent completeness.

## Read state correctly

Treat the stored field values as the source of truth for completeness. `sectionStatus` is only a routing signal:

- `pending` or absent: public research has not been attempted.
- `public_exhausted`: general public research has been attempted; use an official careers source, stored internal data,
  or manual input as appropriate.
- `confirmed`: the section contains persisted data; it may still have empty fields.

Never replace a populated field unless the user explicitly asks for a refresh or accepts a proposed correction. When a
snapshot is insufficient, read the current dossier before deciding or writing.

## Choose the evidence path

- For identity, business context, opportunity thesis, pitch, or culture, read `references/public-web.md`.
- For hiring mix, hiring cadence, or role aging from an official careers source, read `references/careers-site.md`.
- For salary drafts, platform-derived fields, or fields that require manual input, read `references/gap-fill.md`.
- After reopening or compaction, when interpreting “continue,” or when the next work is unclear, read
  `references/recovery-and-transitions.md`.

Read only the reference needed for the current task.

## Evidence model

- **Fact:** directly supported by a retrieved source or stored record. Preserve its source.
- **Inference:** a useful interpretation of facts. Label it and explain the supporting facts.
- **Unknown:** unsupported or unreachable. Keep the field empty; do not convert “not found” into “does not exist.”
- **Conflict:** two credible sources disagree. Preserve both claims, identify the conflict, and prefer neither without a
  defensible reason.

Login-walled sources such as LinkedIn, Maimai, BOSS Zhipin, Liepin, and Kanzhun are out of scope. Do not access, cite,
or bypass them. Research is read-only: never submit a form, apply for a job, contact a person, or trigger another
real-world action.

## Deliver useful progress

Complete one coherent outcome per turn: a researched identity update, an evidence-backed synthesis, a careers-source
update, a reviewable draft, or a clear statement of what remains unknown. Persist structured results only through the
appropriate workbench tool, report failed writes honestly, then offer two or three meaningful next actions.
