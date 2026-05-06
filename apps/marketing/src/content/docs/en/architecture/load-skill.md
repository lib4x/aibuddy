---
title: Skill Loading
description:
  Progressive skill loading via the view_skill tool — two-phase discovery and on-demand content loading following the
  agentskills.io specification
lang: en
order: 14
---

## Overview

The `view_skill(name, path?)` tool implements **progressive skill loading** — a two-phase pattern that keeps the
agent's baseline prompt small while making arbitrarily deep domain knowledge available on demand. It follows the
[agentskills.io specification](https://agentskills.io/specification).

When `path` is omitted, the tool loads `SKILL.md` (full L2 instructions); when present, it reads the resource at that
path (L3 reference material). One tool covers both "load skill" and "read referenced file" actions, avoiding the L1
token cost of a separate `view_skill` + `read_skill_resource` pair. Design rationale: see
[Integration Guide](/docs/zh-cn/agent-skills/integrating-skills#36-l3-访问--skill-怎么读引用文件).

The tool resides in `@zapvol/backend/src/agent/tools/view-skill.tool.ts`, with the skill registry in
`@zapvol/backend/src/agent/skill/registry.ts`.

---

## Two-Phase Loading

### Phase 1 — Metadata in Prompt (L1)

At agent startup, the skill registry scans the skills directory and injects a lightweight listing into the system prompt
(L1 metadata layer):

```
### Skills: `view_skill`

Available Skills:
- **market-research**: Systematic market analysis with competitive intelligence
- **code-review**: Structured code review with security and performance checks
- **data-analysis**: Statistical analysis and visualization workflows
```

Each entry costs ~20–30 tokens. Even with 50 skills, the total L1 overhead stays under 1,500 tokens.

### Phase 2 — Full Content on Demand

When the agent recognizes a user task matching a skill's domain, it calls `view_skill(name="market-research")` (path
omitted). The tool reads the full `SKILL.md` content via the sandbox and returns it as the tool result. The agent then
follows the skill's instructions; if the skill body references `references/x.md`, the agent calls
`view_skill(name="market-research", path="references/x.md")` to fetch it on demand.

This deferred loading means **only activated skills consume context window space**.

---

## Skill Directory Structure

Each skill lives in `{skillsDir}/{name}/`:

```
skills/
  market-research/
    SKILL.md              ← Entry point (frontmatter + instructions)
    references/
      frameworks.md       ← Additional reference files
      templates.md
  code-review/
    SKILL.md
```

### SKILL.md Format

```markdown
---
name: market-research
description: Systematic market analysis with competitive intelligence
description_zh: 系统化市场分析与竞争情报
compatibility: ">=1.0"
allowed-tools: tavily_search exa_company_search filesystem
min_tier: lite
metadata:
  zapvol:
    dependencies:
      python:
        - pandas
        - matplotlib
---

## Instructions

Step-by-step skill instructions here...
```

### Frontmatter Fields

| Field                          | Required | Purpose                                                 |
| ------------------------------ | -------- | ------------------------------------------------------- |
| `name`                         | Yes      | Must match directory name; kebab-case, max 64 chars     |
| `description`                  | Yes      | English description shown in L1 listing                 |
| `description_zh`               | No       | Chinese description variant                             |
| `compatibility`                | No       | Version compatibility range                             |
| `allowed-tools`                | No       | Space-separated tool names this skill may use           |
| `min_tier`                     | No       | Minimum model tier required (`"lite"` or `"ultra"`)     |
| `metadata.zapvol.dependencies` | No       | Auto-installed packages (`python` and/or `node` arrays) |

---

## SkillRegistry

The `skillRegistry` singleton manages skill discovery, caching, and loading:

### Discovery (Phase 1)

On first access to a skills directory, `scanAndCache()` reads all subdirectories, parses `SKILL.md` frontmatter via
`gray-matter`, validates the metadata (name format, length limits, name-directory match), and caches the results.
Subsequent access returns from cache.

### Loading (Phase 2)

`loadFile(skillName, relativePath, sandbox)` reads files through the sandbox's `readFile()` method. For `SKILL.md`, it
strips the frontmatter and returns only the body. For reference files, it returns raw content.

Path traversal is prevented by `sanitizeRelativePath()` — normalized paths containing `..` or absolute paths are
rejected.

### Dependency Installation

After `SKILL.md` is successfully read (and only when `path === "SKILL.md"` — L3 resource reads do not trigger install),
`ensureDependenciesInstalled()` checks the skill metadata for declared dependencies and installs them via the sandbox
shell:

- Python packages: `pip install {packages}`
- Node packages: `npm install -g {packages}`

Package names are validated against a safe-character regex to prevent shell injection. Inside the registry, each `pip`
/ `npm` invocation is individually `.catch`-guarded — any install failure logs a `warn` but never propagates, so a
missing dependency surfaces later via an explicit `shell` / `python` tool error rather than failing the `view_skill`
call.

---

## Compaction

When context compression occurs, the output of `view_skill` **path-omitted calls** (which can be large — full skill
instructions) is compacted to metadata only:

| Before                                | After                                                      |
| ------------------------------------- | ---------------------------------------------------------- |
| Full skill content (500–2,000 tokens) | `{ skillName, path, totalChars, totalLines }` (~20 tokens) |

The compacted form tells the LLM what skill was loaded without preserving the full instructions. If the agent needs the
instructions again, it can call `view_skill(name)` once more.

Calls with a `path` argument (L3 resource reads) are out of scope for this mechanism — they are treated as ordinary
file-read tool results and handled by the generic compaction strategy.

---

## Client Output Reduction

For the client stream, the full skill content is replaced with a simple confirmation:

```typescript
toClientOutput: (output) => ({
  skillName: output.skillName,
  path: output.path,
  content: "Skill activated.",
});
```

This prevents large skill files from bloating the client-side message payload.

---

## Integration Points

| System            | How view_skill integrates                                                       |
| ----------------- | ------------------------------------------------------------------------------- |
| **Prompt (L1)**   | `prompt()` injects skill listing if `sandbox.skillsDir` is set                  |
| **Tool Registry** | Dynamic input schema: `name` enum from scanned directory, `path` optional       |
| **Compaction**    | `compact()` reduces path-omitted call output to metadata summary                |
| **Client Stream** | `toClientOutput()` returns "Skill activated" stub                               |
| **Sandbox**       | Files read through `sandbox.readFile()` — works across all providers            |
