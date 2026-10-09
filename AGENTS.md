# AGENTS.md

> **This project keeps a single source of truth in [`CLAUDE.md`](./CLAUDE.md).**
>
> `AGENTS.md` (the vendor-neutral standard) and `CLAUDE.md` (Claude Code's native
> convention) describe the same project, so to avoid drift this file is a thin
> pointer rather than a second copy.

**Read [`CLAUDE.md`](./CLAUDE.md) for everything**: project overview, tech stack,
monorepo structure, dependency rules, coding conventions, and the STRICT rules
(database migrations, contract-first services, etc.).

Task-specific playbooks live in [`.claude/rules/`](./.claude/rules/):

- [`new-feature.md`](./.claude/rules/new-feature.md) — adding an end-to-end feature
- [`new-tool.md`](./.claude/rules/new-tool.md) — adding an agent tool (cross-package)
- [`server.md`](./.claude/rules/server.md) — server layer (contract-first, mappers)
- [`client.md`](./.claude/rules/client.md) — client layer conventions
- [`api-design.md`](./.claude/rules/api-design.md) — API design
- [`readme.md`](./.claude/rules/readme.md) — README authoring rules
