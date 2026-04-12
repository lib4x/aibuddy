---
paths:
  - "apps/marketing/**/*.md"
  - "apps/marketing/**/*.astro"
  - "apps/marketing/public/docs/**/*.svg"
---

# Documentation & Marketing Site Guide

## SVG Dark Mode Requirement

The docs site uses `data-theme` attribute for theme switching, synced with `color-scheme` on the root element. SVGs
embedded via `<img>` tags (from markdown `![](...)`) respond to `@media (prefers-color-scheme: dark)` through this
`color-scheme` propagation.

**All SVGs in `public/docs/images/` MUST support both light and dark mode:**

1. **Background MUST be transparent** — the page provides the background color
2. **Use CSS classes + `<style>` with `@media (prefers-color-scheme: dark)`** — never hardcode `fill`/`stroke` in
   attributes
3. **Marker arrows need CSS classes too** — `<marker>` inside `<defs>` uses `<path>` with `fill`, which also needs a CSS
   class (e.g. `.arrow-head { fill: ... }`) — this is easy to miss
4. **Connectors use straight lines and right-angle lines only** — use `<line>` for straight segments and `<path>` with
   `H`/`V`/`L` commands for right-angle turns. Never use curves (`Q`, `C`, arcs) for flow arrows

---

## SVG Design Standards — Flat Modern Style

Design philosophy: **minimal, flat, breathable**. Use the fewest visual elements needed to communicate the concept.

### Core Principles

1. **No shadows** — Completely flat. No `<filter>`, no `feDropShadow`.
2. **Text is always neutral** — All text uses universal dark/light colors, never colored to match its box.
3. **Whitespace is structure** — Separate elements with generous spacing, not borders or lines.
4. **Minimal elements** — Fewer boxes, no unnecessary nesting. One level of hierarchy maximum.
5. **Color scarcity = impact** — Most boxes are neutral; only 1-2 "hero" elements per diagram get accent color.

### Diagram Scenarios

Different diagram types call for different color strategies. Identify the scenario first, then apply the matching
pattern.

**Scenario A — Vertical Pipeline** (e.g., write-todos-overview, agent-execution-flow)

Linear top-to-bottom flow. Each section is a full-width band.

- **Rule**: Each horizontal band gets ONE accent fill. Vertical adjacency creates rhythm.
- **Boxes**: Full-width sections use accent fill. No nesting — use text lines inside.
- **Example**: `[data] → [warn] → [ai] → [user]` — one color per row.
- **Progressive cascade**: When showing fallback/escalation (e.g., compaction tiers), use **decreasing width** to
  visually communicate hierarchy. The most common/cheapest path is widest; the last resort is narrowest. Add cost labels
  (`O(1)`, `O(n)`) at the right edge of each band.
- **Branching exception**: When a pipeline fans out to parallel branches (e.g., streamText → 3 outputs), each branch
  gets its own semantic color if the branches represent **different roles** (user output vs tool execution vs
  constraint). This is acceptable because the branches are semantically distinct, not arbitrary.
- **State pills**: In state machine sections, color pills by role (ai=running, tool=generating, user=completed,
  warn=error) to echo the semantic palette used in the main diagram above.

**Scenario B — Dependency / Hierarchy Tree** (e.g., task-subagent-flow)

Tree layout with parent → children relationships where nodes share the same role.

- **Rule**: Color the 1-2 hero nodes. Children/leaves use `box-neutral` (white + thin border).
- **Boxes**: Most nodes are white with `stroke: #e5e7eb` (0.5px). Hero node(s) get accent fill (no stroke).
- **Arrow annotations**: Add small text labels near arrows to explain relationships.

**Scenario B2 — Layered Hierarchy** (e.g., dependency-graph)

Tree layout where each **row/level represents a distinct architectural role**.

- **Rule**: Color by **layer**, not by individual node. Same row = same color.
- **Boxes**: Each row uses the semantic color matching its role (data, ai, user, tool…). No `box-neutral` needed.
- **Effect**: Visual rhythm top-to-bottom tells the story of the architecture levels.
- **Bottom sections** (legends, notes): use `box-neutral` to stay out of the hierarchy.

**Scenario C — Comparison / Side-by-Side** (e.g., architecture-platform, progressive-disclosure)

Two or more columns compared.

- **Rule**: Each column gets its own accent fill (like vertical pipeline rotated). Shared rows use neutral.
- **Boxes**: Column headers use accent fill. Inner items use lighter shade or neutral with thin border.
- **Divider**: Vertical whitespace separates columns, no lines needed.

**Scenario D — Layer Stack** (e.g., architecture-layers, agent-prompt-layers)

Horizontal bands stacked vertically, showing layers.

- **Rule**: Alternate between TWO colors max (e.g., shared=`ai`, platform=`tool`). Not a rainbow.
- **Boxes**: Full-width layer bands with accent fill. Sub-items inside use text only (no inner boxes).
- **If grouping needed**: Use two alternating colors for the two groups (e.g., shared vs platform-specific).

**Scenario E — Sequence / Timeline** (e.g., agent-resumable-sse)

Horizontal message flow between actors over time.

- **Rule**: Actor boxes get accent fills. All message arrows are neutral gray.
- **Boxes**: Only the 2-3 actor boxes at the top are colored. Phase bars use very subtle neutral fills.
- **Lifelines**: Thin dashed lines, color-matched to actor but very light.

**Scenario F — Cycle / Loop** (e.g., ReAct loop, self-extending agent)

Central element with numbered steps flowing in a circle.

- **Rule**: ONE central hero element gets accent fill. Steps arranged around it are neutral.
- **Boxes**: Center = accent fill. Steps = `box-neutral` + thin border. Numbered ①②③…
- **Arrows**: Thin, following the cycle direction. Small text annotations near each arrow.
- **Grouping**: Related sub-sections use dashed border or very light background.

### Color Strategy Summary

| Diagram purpose              | How many accent colors | Which elements get color          |
| ---------------------------- | ---------------------- | --------------------------------- |
| **Compare** items equally    | N (one per item)       | Each compared item                |
| **Show a flow** / process    | 1-2 (hero + output)    | The core engine; output box       |
| **Show layers** / groups     | 2 (alternating)        | Group A vs Group B                |
| **Layered hierarchy**        | N (one per level)      | Each row = its architectural role |
| **Show actors** (timeline)   | 2-3 (one per actor)    | Actor boxes at top only           |
| **Tree** (parent → children) | 1 (hero parent only)   | Root/orchestrator node            |

### Annotation & Labeling

- **Numbered steps**: When showing an ordered process, add step numbers (`①②③` or `1. 2. 3.`) near arrows.
- **Arrow labels**: Brief text annotations near key arrows to explain the relationship (e.g., "depends on", "loads on
  demand").
- **Dashed vs solid**: Use **solid** lines for required/always-present connections. Use **dashed** for
  optional/on-demand.
- **Grouping**: Group related elements with a dashed border (`stroke-dasharray="4,3"`) or extra whitespace. Never use
  solid borders for grouping.

### Box Style by Context

| Context            | Fill                                       | Stroke                              | When                              |
| ------------------ | ------------------------------------------ | ----------------------------------- | --------------------------------- |
| Hero / accent box  | Semantic pastel (e.g., `box-ai`)           | `none`                              | 1-2 key elements per diagram      |
| Default box        | `box-neutral` (`#f3f4f6` / dark `#1f2937`) | `#e5e7eb` / dark `#374151`, `0.5px` | Most boxes in tree/comparison     |
| Section band       | Semantic pastel                            | `none`                              | Full-width rows in pipeline/layer |
| Marketing/isolated | `box-neutral`                              | `#d1d5db`, `0.5px`, dashed          | Isolated/optional elements        |

### Font

Use `font-family="'Libertinus Mono', monospace"` on the root `<svg>` element.

### Typography Hierarchy

| Role           | `font-size` | `font-weight` | Usage                        |
| -------------- | ----------- | ------------- | ---------------------------- |
| Title          | `16`        | `700`         | One per SVG, top center      |
| Subtitle       | `11`        | `400`         | Below title, secondary color |
| Section header | `13`        | `700`         | Box headings                 |
| Label          | `11`        | `600`         | Field names, sub-headings    |
| Body           | `10`        | `400`         | Descriptions, details        |
| Caption        | `9`         | `400`         | Annotations, small notes     |

**Text colors** (universal — never per-box):

| Role                               | Light     | Dark      |
| ---------------------------------- | --------- | --------- |
| Primary text (`.text-primary`)     | `#1f2937` | `#f3f4f6` |
| Secondary text (`.text-secondary`) | `#6b7280` | `#9ca3af` |

**Baseline alignment**: All `<text>` elements MUST use `dominant-baseline="central"`.

### Box Style

- **No `stroke`** — set `stroke="none"` or omit entirely
- **No `filter`** — no shadows, no blur
- **Fill only** — soft pastel in light mode, deep shade in dark mode
- **Border radius**: `rx="8"` for all boxes, `rx="16"` or `rx=height/2` for pills
- **No nesting** — avoid inner boxes. If sub-items are needed, use text lines inside the parent box.

### Spacing Standards

| Measurement             | Value    | Notes                             |
| ----------------------- | -------- | --------------------------------- |
| Section vertical gap    | `≥ 32px` | Between major sections — generous |
| Box horizontal gap      | `≥ 20px` | Between adjacent boxes            |
| Text padding inside box | `16px`   | All sides                         |
| Canvas edge margin      | `40px`   | Content to viewBox edge           |

### Arrow & Connector Standards

Arrows should be subtle, not the visual focus:

| Element                       | Stroke width                   | Color (light / dark)  |
| ----------------------------- | ------------------------------ | --------------------- |
| Flow arrows                   | `1`                            | `#9ca3af` / `#6b7280` |
| Spread lines (fan-out/fan-in) | `0.75`                         | `#d1d5db` / `#4b5563` |
| Dashed lines                  | `1` + `stroke-dasharray="4,3"` | `#d1d5db` / `#4b5563` |

- **Marker definition**: `viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6"` (smaller than before)
- **Marker fill**: Same as arrow stroke color (`.arrow-head`)
- **No colored arrows** — all arrows are neutral gray

---

## Markdown Flow Diagram Rules

**NEVER use box-drawing characters** (`─`, `│`, `├`, `└`, `──→`, `└──►`) to draw flow diagrams in Markdown. These
characters depend on monospace font rendering and break alignment across different environments (browsers, editors,
mobile, PDF).

**Use instead:**

| Need                        | Solution                          | Example                                |
| --------------------------- | --------------------------------- | -------------------------------------- | ----- | ------ | ----------- | --- |
| Complex flow / architecture | SVG image                         | `![Flow](/docs/images/xxx.svg)`        |
| Simple state chain          | Inline code with `→`              | `` `pending → in_progress → done` ``   |
| Step sequence               | Numbered list                     | `1. Spawn 2. Run 3. Return`            |
| State grouping / comparison | Table                             | `                                      | Phase | States | Description | `   |
| Directory tree              | Code block with ASCII-safe indent | Use spaces + `├──` only for file trees |

**File/directory trees** are the sole exception — `├──` / `└──` are acceptable in code blocks for showing file structure
because they are always rendered in monospace context and their alignment is stable.

---

## CSS Class Naming Convention

| Pattern                  | Usage                             | Example                             |
| ------------------------ | --------------------------------- | ----------------------------------- |
| `.box-{role}`            | Fill-only rect (no stroke)        | `.box-ai`, `.box-tool`, `.box-data` |
| `.pill-{role}`           | Fill-only pill with `rx=height/2` | `.pill-user`                        |
| `.text-primary`          | Universal primary text            | Always `#1f2937` / dark `#f3f4f6`   |
| `.text-secondary`        | Universal secondary text          | Always `#6b7280` / dark `#9ca3af`   |
| `.arrow` / `.arrow-head` | Neutral arrow line/marker         | `#9ca3af` / dark `#6b7280`          |
| `.spread`                | Fan-out/fan-in connector          | Lighter than arrow                  |
| `.bg`                    | Always `fill: transparent`        | Canvas background                   |

**Removed** (not used in flat style): `.box-inner-*`, `.text-{role}`, `.text-{role}-sub`, `.bar-{role}`,
`.text-on-accent`, `.border`, `.note-bg`, `.arrow-{role}`, stroke-based classes.

---

## SVG Template

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="..." font-family="'Libertinus Mono', monospace">
  <style>
    .bg { fill: transparent }
    .text-primary { fill: #1f2937 }
    .text-secondary { fill: #6b7280 }
    .arrow { stroke: #9ca3af }
    .arrow-head { fill: #9ca3af }
    .spread { stroke: #d1d5db }
    .box-ai { fill: #c7d2fe }
    .box-data { fill: #bfdbfe }
    .box-tool { fill: #99f6e4 }
    .box-user { fill: #bbf7d0 }
    .box-warn { fill: #fde68a }
    .box-neutral { fill: #f3f4f6 }

    @media (prefers-color-scheme: dark) {
      .text-primary { fill: #f3f4f6 }
      .text-secondary { fill: #9ca3af }
      .arrow { stroke: #6b7280 }
      .arrow-head { fill: #6b7280 }
      .spread { stroke: #4b5563 }
      .box-ai { fill: #1e1b4b }
      .box-data { fill: #1e3a5f }
      .box-tool { fill: #042f2e }
      .box-user { fill: #052e16 }
      .box-warn { fill: #451a03 }
      .box-neutral { fill: #1f2937 }
    }
  </style>

  <defs>
    <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4"
            markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 7 4 L 0 7 z" class="arrow-head"/>
    </marker>
  </defs>

  <rect width="..." height="..." class="bg"/>
  <text class="text-primary" dominant-baseline="central" font-size="16" font-weight="700">Title</text>
  <rect rx="8" class="box-ai"/>
  <text class="text-primary" dominant-baseline="central" font-size="13" font-weight="700">Header</text>
  <line class="arrow" stroke-width="1" marker-end="url(#arr)"/>
</svg>
```

---

## Semantic Color Palette

Colors represent **meaning**, not decoration. Every box, text, and arrow must use a semantic role from this table. The
same role MUST use the same color across ALL diagrams. Never assign colors by visual preference — assign by what the
element **represents**.

### Semantic Roles

| Role               | Meaning                          | Use for                                                               |
| ------------------ | -------------------------------- | --------------------------------------------------------------------- |
| **Indigo** (`ai`)  | AI / Model / Core engine         | Agent, LLM, orchestrator, streamText, prompt assembly, shared backend |
| **Blue** (`data`)  | Data / Context / Storage         | Messages, memory, compaction, databases, repositories, common types   |
| **Teal** (`tool`)  | Tool / Execution / Sandbox       | Tool calls, sandbox, shell, filesystem, MCP tools                     |
| **Green** (`user`) | User / Input / Output            | User messages, deliverables, completion, client-side, app package     |
| **Amber** (`warn`) | Warning / Constraint / Threshold | Token limits, error states, policy rules, boundary violations         |
| **Slate-gray**     | Connectors / Neutral             | Arrows, lines, legends, notes, canvas border                          |

### Cross-Diagram Consistency Examples

- `@zapvol/backend` is always **Indigo** (it contains the AI agent engine)
- `@zapvol/common` is always **Blue** (pure data types)
- `@zapvol/app` is always **Green** (user-facing)
- Tool Execution boxes are always **Teal**
- Token budget warnings are always **Amber**
- The `complete` / `Completion` box is always **Green** (user output)

### Color Values (light → dark)

In flat style, only **fill** is needed (no stroke, no inner, no bar). Text is always neutral.

**Neutral**

| Element          | Light     | Dark      |
| ---------------- | --------- | --------- |
| Primary text     | `#1f2937` | `#f3f4f6` |
| Secondary text   | `#6b7280` | `#9ca3af` |
| Arrow            | `#9ca3af` | `#6b7280` |
| Spread line      | `#d1d5db` | `#4b5563` |
| Neutral box fill | `#f3f4f6` | `#1f2937` |

**Semantic box fills** (fill only — no stroke, no shadow)

| Role                       | CSS class   | Light fill | Dark fill |
| -------------------------- | ----------- | ---------- | --------- |
| AI / Model / Core          | `.box-ai`   | `#c7d2fe`  | `#1e1b4b` |
| Data / Context / Storage   | `.box-data` | `#bfdbfe`  | `#1e3a5f` |
| Tool / Execution / Sandbox | `.box-tool` | `#99f6e4`  | `#042f2e` |
| User / Input / Output      | `.box-user` | `#bbf7d0`  | `#052e16` |
| Warning / Constraint       | `.box-warn` | `#fde68a`  | `#451a03` |

**Neutral box** (used for default/non-hero elements in tree diagrams):

`.box-neutral { fill: #f9fafb; stroke: #e5e7eb; stroke-width: 0.5 }` → dark `{ fill: #111827; stroke: #374151 }`

This is the ONLY box style that uses a thin stroke. All accent boxes are fill-only.

---

## Design Principles (Reference)

Derived from analysis of professional AI architecture diagrams (Anthropic, Stripe, Vercel, agentskills.io):

1. **Color scarcity = impact** — Most boxes neutral; only 1-2 hero elements per diagram get accent color. Exception:
   layered/comparison diagrams where each row or item has a distinct semantic role.
2. **White/neutral is the default** — Accent fills are the exception, not the rule.
3. **Text is always neutral** — Never color text to match its box. `text-primary` and `text-secondary` only.
4. **Flat, no decoration** — No shadows, no gradients, no colored strokes on accent boxes.
5. **Whitespace is structure** — Generous spacing replaces borders and lines for visual grouping.
6. **Align corresponding elements** — In side-by-side layouts, left and right items at the same Y position.
7. **Content must fit its box** — Never allow text to overflow. Shorten text, use smaller font, or widen box.
8. **Progressive narrowing** — For cascade/fallback flows, each level is narrower than the previous.
9. **Monospace font** — `Libertinus Mono` for all SVGs. Gives a technical, precise feel.
