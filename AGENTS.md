# AGENTS.md

> **This project keeps a single source of truth in [`CLAUDE.md`](./CLAUDE.md).**
>
> `AGENTS.md` (the vendor-neutral standard) and `CLAUDE.md` (Claude Code's native convention) describe the same project,
> so to avoid drift this file is a thin pointer rather than a second copy.

**Read [`CLAUDE.md`](./CLAUDE.md) for everything**: project overview, tech stack, monorepo structure, dependency rules,
coding conventions, and the STRICT rules (database migrations, contract-first services, etc.).

## Required task-specific rules

Before editing files, read all rule files applicable to the task. These files contain mandatory project instructions,
not optional references. If the task expands, read newly applicable rules before continuing.

Paths below are relative to the repository root. The `paths` frontmatter in rule files describes their intended scope;
use this index to select and read them explicitly rather than relying on automatic loading of `.claude/rules/`.

| Task or affected files                                                | Required rule                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------- |
| TypeScript/TSX changes under `packages/` or `apps/`                   | [`naming.md`](./.claude/rules/naming.md)                       |
| Client changes under `packages/app/`, `apps/web/`, or `apps/desktop/` | [`client.md`](./.claude/rules/client.md)                       |
| Creating, replacing, reviewing, or integrating brand illustrations    | [`illustrations.md`](./.claude/rules/illustrations.md)         |
| Server TypeScript changes under `apps/server/`                        | [`server.md`](./.claude/rules/server.md)                       |
| API routes, client API modules, or shared API schemas                 | [`api-design.md`](./.claude/rules/api-design.md)               |
| Adding an end-to-end feature                                          | [`new-feature.md`](./.claude/rules/new-feature.md)             |
| Adding or changing an agent tool's cross-package integration          | [`new-tool.md`](./.claude/rules/new-tool.md)                   |
| Root, app, or package README changes                                  | [`readme.md`](./.claude/rules/readme.md)                       |
| Admin permissions, admin UI/routes, or RBAC service changes           | [`admin-permissions.md`](./.claude/rules/admin-permissions.md) |

Multiple rules may apply to the same task. Read all applicable rules. Keep rule content in `CLAUDE.md` and
`.claude/rules/`; this file only provides the entry point and required-reading index so Claude and Codex share a single
source of truth.
