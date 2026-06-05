---
paths:
  - "apps/marketing/**/*.md"
  - "apps/marketing/**/*.astro"
  - "apps/marketing/public/docs/**/*.svg"
---

# Documentation & Marketing Site Guide

## No emojis in docs

**Hard rule: no emojis in any Markdown, Astro, or SVG under `apps/marketing/` / docs content.**

Banned: ✅ ❌ ⚠️ 🔥 🚀 💡 👉 🎉 🤖 ⏹ and any other pictographic / colored emoji (including `VARIATION SELECTOR-16`
variants, e.g. `⚠︎` + U+FE0F becomes the yellow triangle `⚠️`).

**Why**: emojis render inconsistently across OS / browser / terminal / RSS readers; they pull focus away from text; they
don't translate across locales well; they clutter table cells and code comments with color the rest of the page doesn't
have; and once present they invite more, degrading the flat-modern aesthetic the diagrams standardize on.

**Allowed substitutes**:

| Use case                         | Replace with                                                             |
| -------------------------------- | ------------------------------------------------------------------------ |
| Boolean tick/cross in tables     | `Yes` / `No` — or a verdict word like `Safe` / `Unsafe` / `Pollutes`     |
| Good/bad labels in code comments | `// OK — ...` / `// WRONG — ...`                                         |
| Warning callouts                 | Inline text ("Careful:" / "Note:"), or a blockquote `> **Careful**: ...` |
| Icon references in UI docs       | Icon component name as text (e.g. `AlertTriangle icon`, `XCircle icon`)  |
| Bullet points                    | Markdown `-` list items — don't decorate with emoji bullets              |
| Tone / warmth                    | Written tone. Prose does the work.                                       |

**Pure typographic Unicode is fine** (not emoji): `→` `←` `⇄` `·` `—` `×` — these are glyphs not pictograms and render
as text with the page font. When in doubt, if Windows / macOS would render it in color with the emoji font, it's an
emoji and banned.

**Enclosed alphanumerics are also fine** for **semantic numbering only** (phase markers, ordered steps):
`①②③④⑤⑥⑦⑧⑨⑩ … ⑳`. Windows / macOS / Chrome render these as regular font glyphs, not emoji font. Use when a numeric index
carries semantic weight ("step 1 of 5", "phase ③"); do not use as bullet decoration or stylistic flourish. Plain `1.`
`2.` `3.` remains the default for ordinary lists.

Applies to: markdown prose, tables, code comment strings inside fenced code blocks, SVG `<text>` content, Mermaid
`Note over` strings, frontmatter `description`. Applies equally to `en/` and `zh-cn/` trees.

## Diagram Tool Choice — Mermaid vs SVG

The project uses **hand-authored SVG for all diagrams except sequence diagrams**. Mermaid is scoped to one specific
scenario — `sequenceDiagram`:

### The rule (exhaustive)

| Diagram type                                                     | Tool                            |
| ---------------------------------------------------------------- | ------------------------------- |
| **Sequence diagram** — actors / components interacting over time | **Mermaid** (`sequenceDiagram`) |
| Everything else                                                  | **SVG**                         |

**Everything else** explicitly includes: flowcharts, state machines, gantt / timelines (including entity-lifetime
charts), class diagrams, ER diagrams, architecture maps, dependency trees, pipelines, layer stacks, side-by-side
comparisons, and cycle / loop diagrams.

### Why only sequence diagrams

Sequence diagrams are genuinely painful to hand-author — inserting a single message between two actors forces every
subsequent message's y-coord to shift, activation bars to reposition, and crossing-line routing to recompute. Mermaid's
`sequenceDiagram` auto-layout handles all of this from a 10-line text source.

All other diagram types — including gantt / entity-lifetime charts that conceptually look similar — either have visual
storytelling elements that matter (band widths, color layering, custom spatial metaphors) or Mermaid's default styling
(axis ticks, section stripes, task bar colors) doesn't integrate with the flat-modern aesthetic without fragile
multi-class CSS overrides. Hand-SVG remains the cheaper and prettier option for everything except sequence flow.

### Mermaid — how to use

Mermaid code blocks in markdown are transformed by a small remark plugin (`src/integrations/remark-mermaid-raw.mjs`)
into `<div class="mermaid">...</div>` HTML. The client-side runtime in `DocsLayout.astro` lazy-loads `mermaid` on pages
with diagrams, applies the theme variables matching the site palette, and renders in-place. Pages without sequence
diagrams never download the Mermaid bundle.

Author diagrams as fenced code blocks with the `mermaid` language tag:

````md
```mermaid
sequenceDiagram
  actor Client
  participant Orch as Task Orchestrator
  participant Engine as Agent Engine
  Client->>Orch: POST /task/execute
  Orch->>Engine: runAgentStream(params)
  Engine-->>Orch: AgentRunResult
  Orch-->>Client: SSE stream
```
````

Use `Note over Actor1,Actor2: Phase label` to mark phase boundaries without introducing extra visual weight. Parallel /
alternative branches use Mermaid `par / alt` blocks. For asynchronous side-effects (fire-and-forget jobs), prefer
self-messages (`Orch->>Orch: enqueue job`) rather than pretending there's a reply.

### Sequence diagram authoring rules

**1. Right-angle self-messages — already configured globally.** Self-messages (`A->>A: ...`) are drawn as right-angle
hooks (`h / v / h`), not bezier curves. This matches the "no curves" rule enforced on SVG connectors. The site-level
`mermaid.initialize` in `DocsLayout.astro` sets `sequence.rightAngles: true`, so authors do **not** need front-matter
overrides like `---\nconfig:\n  rightAngles: true\n---`. Do not add per-diagram theme directives; they break consistent
theming.

**2. Participant aliases — single line only.** Use `·` (middle dot, a typographic Unicode glyph) to append a subtitle to
the actor label:

```
participant L1 as ToolLoopAgent · settings
participant L2 as streamText · loop
```

**Do NOT use `<br/>`** in the `as` alias — Mermaid v11's parser is unstable with HTML tags inside participant aliases
and can silently fail to render the entire diagram (empirically observed: lifecycle.md's diagram disappeared when L1/L2/
L3 used `<br/>` aliases). Well-formed self-closed HTML (`<br/>`, `<b>…</b>`) inside **message / note** text is fine; the
alias position specifically is not. For unclosed / unknown tags inside labels, see rule 3.

**3. Generic type notation in labels — no angle brackets `<T>`.** Mermaid renders message and note labels through a
`<foreignObject>` HTML block, so any unclosed / unknown tag in the label text is interpreted by the browser's HTML
parser — it opens a phantom element and swallows the rest of the label (and often subsequent messages). TypeScript-style
generic notation triggers this:

| Label as written               | Parser sees                                    | Outcome                                                                                 |
| ------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| `ReadableStream<Uint8Array>`   | Opening tag `<uint8array>` (unknown, unclosed) | Everything after `<Uint8Array>` becomes phantom child content; label truncates / breaks |
| `ReadableStream(Uint8Array)`   | Plain text                                     | Renders correctly                                                                       |
| `ReadableStream of Uint8Array` | Plain text                                     | Renders correctly                                                                       |
| `byte stream`                  | Plain text                                     | Renders correctly                                                                       |

Workarounds: use parentheses `(T)`, the word `of`, or reword. Self-closed `<br/>` remains safe because the `/` closes
the element. This bit `end-to-end.md` — the diagram silently broke until the two generic labels were reworded.

**4. Tier coloring — use `rect rgba(...)` phase blocks, not `box`.**

Mermaid exposes two tier-coloring mechanisms that look similar but differ sharply:

| Mechanism                    | Visual                                                                                                                   | When to use                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `box rgb(...) Label`         | Full-height vertical stripe spanning the grouped participants over the entire diagram height — a blanket tier background | Avoid. The saturated block dominates visually and clashes with the flat-modern aesthetic, even at low opacity. |
| `rect rgba(R,G,B,α) ... end` | Horizontal time-slice shading wrapping a subset of messages — a phase highlight, 0 ≤ α ≤ 0.2                             | Use for phase grouping.                                                                                        |

Pattern — wrap a phase's messages in a `rect` block plus a `Note over` header:

```mermaid
sequenceDiagram
    participant A
    participant B
    participant C
    rect rgba(251, 191, 36, 0.18)
      Note over A,C: ③ Stream construction
      A->>B: begin stream
      B-->>A: first chunk
    end
```

`rgba` keeps the phase a soft tint rather than a color block; `α` of 0.15–0.20 is the sweet spot. Pair each `rect` with
a `Note over` at the top whose label uses an enclosed-alphanumeric numbering marker (`①` `②` `③` …) so phase order is
unambiguous on first read. Stick to the project's semantic palette — for phase tints, prefer warm hues (amber
`251, 191, 36` · rose `244, 114, 182`) for action phases and cool hues (green `52, 211, 153` · blue `96, 165, 250`) for
success / settle phases.

The markdown alpha is the **sole knob** — `DocsLayout.astro`'s themeCSS intentionally does **not** compound a CSS
`opacity` multiplier on `rect.rect`. (It used to, calibrated for solid `box rgb(...)` fills; once we moved to
`rect rgba(..., 0.18)` the compound multiplied to ~5 % effective alpha and made phase tints invisible, especially on the
white page in light mode. Don't re-introduce that multiplier without re-calibrating the whole pipeline.)

**5. Complexity ceiling — when Mermaid is no longer the right tool.** If a sequence diagram has **all three** of: (a) ≥
5 participants; (b) ≥ 20 messages; (c) nested `loop` blocks or `opt` blocks combined with multi-line `<br/>` labels on
notes/messages — fall back to hand-SVG. Mermaid's uniform `messageMargin` + lack of per-row tuning makes such diagrams
feel cramped no matter how tuned the theme. `end-to-end.md` (9 actors, 26 messages) and `lifecycle.md` (4 actors, 29
messages, nested loops + 9 multi-line notes) are documented fallbacks; both ship as SVG.

### Mermaid theme alignment

The DocsLayout runtime passes `themeVariables` + `themeCSS` that mirror the SVG palette
(`box-ai / box-data / box-tool / box-user / box-warn / box-coord`) and handles dark mode by reading `data-theme` on
`<html>` plus a `MutationObserver` that re-renders on theme toggle.

**Do not** set per-diagram themes via the `%%{init: { 'theme': ... } }%%` directive. Authors write pure Mermaid source;
the layout enforces consistent theming.

**No per-participant styling in sequence diagrams.** Mermaid `sequenceDiagram` does not support `classDef` / `class`
syntax — those are flowchart-only features. Participant colors are controlled globally via `themeVariables` in the
DocsLayout runtime config. Do not attempt to add `class` statements to sequence diagrams. For tier / phase coloring, use
the `rect rgba(...)` phase-block pattern documented above — not `box` grouping, not per-participant hacks.

---

## Data-driven chart components

For diagrams that benefit from data-driven authoring (funnel, bar chart, comparison grid, timeline, etc.), **hand-write
a typed Astro component** that takes data props and emits SVG. Reference implementation:
`apps/marketing/src/components/docs/Funnel.astro` — typed `stages` prop, computed bar widths, SVG output via
`<Fragment set:html={svgString} />`.

### Why not React chart libraries

Validated, do not re-run this experiment: **Recharts / Nivo / Tremor / Victory do not work under Astro static SSR.**
They assume client DOM measurement (`getBoundingClientRect()` and similar) for internal layout. Astro renders React
components at build time without a DOM, producing this result for Recharts `FunnelChart`:

```html
<div class="recharts-wrapper" style="width:760px;height:300px"></div>
<!-- wrapper ships; SVG body never renders -->
```

Tested in `apps/marketing` with `recharts@^3.8.0` against `@astrojs/react@^5.0.1`. The wrapper `<div>` is in the output
but the chart paths are missing because Recharts defers layout computation to a useEffect that never fires during
synchronous server render.

**Do not "fix" this with `client:load` / `client:visible`.** That ships 80 KB+ of React + chart library JS per page for
a single static diagram. The point of Astro SSR is zero client JS for read-only docs content — adding a chart library
client-side defeats it.

Hand-writing Astro components is the steady-state architecture for this docs site. If a future case appears that
genuinely cannot be hand-authored (e.g. complex sankey / heatmap geometry, or auto-generating dozens of charts from a
data source), re-evaluate at that point. Do not pre-adopt a chart library in anticipation.

### Component author checklist

When adding a new chart-type component (`BarChart.astro`, `Comparison.astro`, `Timeline.astro`, etc.), follow the
Funnel.astro template:

- **TypeScript `Props` interface — plain `interface Props`, no `export` keyword.** Astro's esbuild frontmatter parser
  rejects `export interface` / `export type` in this version (validated build error with `@astrojs/mdx@^5.0.3`). Plain
  `interface Props` is auto-recognized by Astro for component prop typing
- Data-driven layout: compute coordinates and dimensions from props, not hard-coded numbers
- Style block inline inside the SVG element with CSS variables for theme tokens (matches hand-SVG convention)
- Class names prefixed (e.g. `.funnel-box-data`, not `.box-data`) to avoid leaking into the page CSS scope
- Both `@media (prefers-color-scheme: dark)` and `[data-theme="dark"]` selectors so OS preference + site toggle both
  work (same dual-mode rule as standalone SVGs)
- Output via `<Fragment set:html={svgString} />` so the SVG style block isn't auto-scoped by Astro
- Bilingual SVG pair rule does not apply — the same component renders both languages from translated `stages` props

---

## SVG Dark Mode Requirement

The docs site uses a `data-theme="light|dark"` attribute on `<html>` for theme switching (driven by the user-visible
toggle and `localStorage`). It also sets `style.colorScheme` on `<html>` to match. **`color-scheme` does NOT cause
`@media (prefers-color-scheme: ...)` to flip** — that media query always reflects the OS preference. So an SVG that only
reacts to `prefers-color-scheme` will render with the wrong palette whenever the user's site toggle differs from their
OS theme.

To work in every combination of `(OS theme × site toggle × direct-open SVG)`, every SVG ships **both** mechanisms:

- `@media (prefers-color-scheme: dark) { ... }` — fallback for direct-open SVGs (no `data-theme` ancestor) and the
  out-of-the-box experience before the user touches the toggle.
- `[data-theme="dark"] .x { ... }` and `[data-theme="light"] .x { ... }` — the docs page sets `data-theme` on `<html>`,
  so these win over the media query (higher specificity: attribute + class) whenever the SVG is inlined into the page.

**All SVGs in `public/docs/images/` MUST support both light and dark mode:**

1. **Background MUST be transparent** — the page provides the background color
2. **Use CSS classes + `<style>` with both selectors** — `@media (prefers-color-scheme: dark)` for direct viewing AND
   `[data-theme="dark"] .foo` / `[data-theme="light"] .foo` so the site toggle wins over OS preference. Never hardcode
   `fill`/`stroke` in attributes
3. **Marker arrows need CSS classes too** — `<marker>` inside `<defs>` uses `<path>` with `fill`, which also needs a CSS
   class (e.g. `.arrow-head { fill: ... }`) — this is easy to miss
4. **Connectors use straight lines and right-angle lines only** — use `<line>` for straight segments and `<path>` with
   `H`/`V`/`L` commands for right-angle turns. Never use curves (`Q`, `C`, arcs) for flow arrows. **Exception — Scenario
   F (Cycle / Loop) main rotation arrows.** When the diagram is a closed cycle (every step's output feeds the next,
   closing back to start), the main rotation arrows MAY use elliptical-arc paths (`A` command) following the same
   ellipse on which the step boxes sit — this conveys "rotation" in a way straight-segment polygons cannot. Reject /
   fallback paths within the same cycle diagram still use straight or right-angle (the visual contrast separates "main
   flow" from "exception flow"). Apply this exception only to true closed cycles — not to one-way pipelines or DAGs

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
- **Boxes**: Most nodes are white with `stroke: #d1d5db` (0.5px). Hero node(s) get accent fill (no stroke).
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

| Context           | Fill                                       | Stroke                              | When                              |
| ----------------- | ------------------------------------------ | ----------------------------------- | --------------------------------- |
| Hero / accent box | Semantic pastel (e.g., `box-ai`)           | `none`                              | 1-2 key elements per diagram      |
| Default box       | `box-neutral` (`#f9fafb` / dark `#111827`) | `#d1d5db` / dark `#374151`, `0.5px` | Most boxes in tree/comparison     |
| Section band      | Semantic pastel                            | `none`                              | Full-width rows in pipeline/layer |
| Group border      | `none` (transparent)                       | `#d1d5db`, `0.5px`, dashed          | Grouping related elements         |

### Font

Use `font-family="'Geist Mono Variable', ui-monospace, monospace"` on the root `<svg>` element. Geist Mono is the mono
register of the Geist family — paired with `Geist Variable` (Vercel's open-source pairing, designed as a single system)
for everything outside code (UI chrome, docs prose body, marketing pages, brand wordmark). Geist Mono's clean modern
geometry and matched metrics with Geist Sans pair naturally with the flat-modern SVG aesthetic.

**How docs SVGs pick up Geist Mono**: `src/integrations/remark-inline-svg.mjs` runs at build time and replaces
`![](/docs/images/xxx.svg)` with the SVG file's contents inlined directly into the rendered HTML. Inlined SVGs live
inside the page's document, so the page-level `@font-face` (loaded via `@fontsource-variable/geist-mono` in
`globals.css`) reaches the SVG's `<text>` elements automatically. SVGs do **not** embed their own `@font-face` —
fontsource ships the woff2 from `node_modules/`, not `/public/fonts/`, so a self-referencing `@font-face` would have a
broken `url()`. Direct-open SVGs fall back to `ui-monospace, monospace`.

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
- **One level of nesting max** — accent box may contain `box-neutral` sub-boxes for internal components (e.g., service
  modules). Never nest accent inside accent.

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

| Need                                                                                  | Solution                             | Example                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------- |
| Sequence diagram (actors / components over time)                                      | Mermaid `sequenceDiagram` code block | See [Diagram Tool Choice](#diagram-tool-choice--mermaid-vs-svg) |
| Any other diagram (flowchart, state, gantt, pipeline, layer stack, architecture, ...) | SVG image                            | `![Flow](/docs/images/xxx.svg)`                                 |
| Simple state chain                                                                    | Inline code with `→`                 | `` `pending → in_progress → done` ``                            |
| Step sequence                                                                         | Numbered list                        | `1. Spawn 2. Run 3. Return`                                     |
| State grouping / comparison                                                           | Table                                | Markdown table with headers                                     |
| Directory tree                                                                        | Code block with ASCII-safe indent    | Use spaces + `├──` only for file trees                          |

**File/directory trees** are the sole exception — `├──` / `└──` are acceptable in code blocks for showing file structure
because they are always rendered in monospace context and their alignment is stable.

---

## CSS Class Naming Convention

| Pattern                  | Usage                             | Example                                    |
| ------------------------ | --------------------------------- | ------------------------------------------ |
| `.box-{role}`            | Fill-only rect (no stroke)        | `.box-ai`, `.box-tool`, `.box-coord`       |
| `.box-neutral`           | White fill + thin gray-300 stroke | Inner sub-boxes, default/non-hero elements |
| `.pill-{role}`           | Fill-only pill with `rx=height/2` | `.pill-user`                               |
| `.text-primary`          | Universal primary text            | Always `#1f2937` / dark `#f3f4f6`          |
| `.text-secondary`        | Universal secondary text          | Always `#6b7280` / dark `#9ca3af`          |
| `.arrow` / `.arrow-head` | Neutral arrow line/marker         | `#9ca3af` / dark `#6b7280`                 |
| `.spread`                | Fan-out/fan-in connector          | Lighter than arrow                         |
| `.group`                 | Dashed grouping border (no fill)  | `stroke: #d1d5db; stroke-dasharray: 4,3`   |
| `.bg`                    | Always `fill: transparent`        | Canvas background                          |

---

## SVG Template

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="..." font-family="'Geist Mono Variable', ui-monospace, monospace">
  <style>
    .bg { fill: transparent }
    .text-primary { fill: #1f2937 }
    .text-secondary { fill: #6b7280 }
    .arrow { stroke: #9ca3af }
    .arrow-head { fill: #9ca3af }
    .spread { stroke: #d1d5db }
    .box-ai { fill: #c7d2fe }
    .box-data { fill: #bfdbfe }
    .box-tool { fill: #ccfbf1 }
    .box-user { fill: #bbf7d0 }
    .box-warn { fill: #fef3c7 }
    .box-coord { fill: #fecdd3 }
    .box-neutral { fill: #f9fafb; stroke: #d1d5db; stroke-width: 0.5 }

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
      .box-coord { fill: #4c0519 }
      .box-neutral { fill: #111827; stroke: #374151 }
    }

    /* Site-toggled themes — override @media (prefers-color-scheme) when docs page sets data-theme. */
    [data-theme="dark"] .text-primary { fill: #f3f4f6 }
    [data-theme="dark"] .text-secondary { fill: #9ca3af }
    [data-theme="dark"] .arrow { stroke: #6b7280 }
    [data-theme="dark"] .arrow-head { fill: #6b7280 }
    [data-theme="dark"] .spread { stroke: #4b5563 }
    [data-theme="dark"] .box-ai { fill: #1e1b4b }
    [data-theme="dark"] .box-data { fill: #1e3a5f }
    [data-theme="dark"] .box-tool { fill: #042f2e }
    [data-theme="dark"] .box-user { fill: #052e16 }
    [data-theme="dark"] .box-warn { fill: #451a03 }
    [data-theme="dark"] .box-coord { fill: #4c0519 }
    [data-theme="dark"] .box-neutral { fill: #111827; stroke: #374151 }
    [data-theme="light"] .text-primary { fill: #1f2937 }
    [data-theme="light"] .text-secondary { fill: #6b7280 }
    [data-theme="light"] .arrow { stroke: #9ca3af }
    [data-theme="light"] .arrow-head { fill: #9ca3af }
    [data-theme="light"] .spread { stroke: #d1d5db }
    [data-theme="light"] .box-ai { fill: #c7d2fe }
    [data-theme="light"] .box-data { fill: #bfdbfe }
    [data-theme="light"] .box-tool { fill: #ccfbf1 }
    [data-theme="light"] .box-user { fill: #bbf7d0 }
    [data-theme="light"] .box-warn { fill: #fef3c7 }
    [data-theme="light"] .box-coord { fill: #fecdd3 }
    [data-theme="light"] .box-neutral { fill: #f9fafb; stroke: #d1d5db; stroke-width: 0.5 }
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
| **Rose** (`coord`) | Coordination / Orchestration     | Coordinators, routers, dependency resolution, lifecycle management    |
| **Slate-gray**     | Connectors / Neutral             | Arrows, lines, legends, notes, canvas border                          |

### Cross-Diagram Consistency Examples

- `@zapvol/backend` is always **Indigo** (it contains the AI agent engine)
- `@zapvol/common` is always **Blue** (pure data types)
- `@zapvol/app` is always **Green** (user-facing)
- Tool Execution boxes are always **Teal**
- Token budget warnings are always **Amber**
- Coordinators / routers are always **Rose**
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
| Neutral box fill | `#f9fafb` | `#111827` |

**Semantic box fills** (fill only — no stroke, no shadow)

| Role                         | CSS class    | Light fill | Dark fill | Note              |
| ---------------------------- | ------------ | ---------- | --------- | ----------------- |
| AI / Model / Core            | `.box-ai`    | `#c7d2fe`  | `#1e1b4b` | indigo-200        |
| Data / Context / Storage     | `.box-data`  | `#bfdbfe`  | `#1e3a5f` | blue-200          |
| Tool / Execution / Sandbox   | `.box-tool`  | `#ccfbf1`  | `#042f2e` | teal-100 (L≈89%)  |
| User / Input / Output        | `.box-user`  | `#bbf7d0`  | `#052e16` | green-200         |
| Warning / Constraint         | `.box-warn`  | `#fef3c7`  | `#451a03` | amber-100 (L≈89%) |
| Coordination / Orchestration | `.box-coord` | `#fecdd3`  | `#4c0519` | rose-200          |

**Neutral box** (used for default/non-hero elements in tree diagrams):

`.box-neutral { fill: #f9fafb; stroke: #d1d5db; stroke-width: 0.5 }` → dark `{ fill: #111827; stroke: #374151 }`

This is the ONLY box style that uses a thin stroke. All accent boxes are fill-only.

**Perceptual weight normalization**: Tailwind -200 levels have inconsistent perceived weight across hues (amber-200
L≈77%, indigo-200 L≈89%). To normalize, warm/saturated hues use -100 instead of -200: `box-tool` uses teal-100,
`box-warn` uses amber-100. All fills now fall within L≈85-90%, giving uniform visual weight. The `box-neutral` border is
`#d1d5db` (gray-300) instead of gray-200, ensuring visibility against all light fills.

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
9. **Monospace font** — `Geist Mono Variable` for all SVGs. Matches `--font-mono` on the docs page so in-diagram labels
   read the same as surrounding code blocks.
