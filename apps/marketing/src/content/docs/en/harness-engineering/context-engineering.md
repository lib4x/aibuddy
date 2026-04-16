---
title: Context Engineering
description:
  Managing the model's finite attention — from prompt engineering to context engineering, including compaction,
  structured notes, sub-agents, and progressive disclosure
lang: en
order: 5
---

## From Prompt Engineering to Context Engineering

**Prompt engineering** optimizes the instructions you give a model for a single call. **Context engineering** manages
the entire information lifecycle across the model's context window — system prompts, tools, external data, message
history, and everything in between.

The shift matters because agents are not single-call systems. They operate over multiple turns, accumulating tool
results, reasoning traces, and user messages. Eventually, the context window fills up. What you do about that determines
whether your agent maintains coherence or degrades into incoherence.

> "Building with language models is becoming less about finding the right words for your prompts, and more about
> answering the broader question: what configuration of context is most likely to generate the model's desired
> behavior?"

---

## The Attention Budget

LLMs have finite attention capacity. Research on "needle-in-a-haystack" benchmarks reveals **context rot** — as token
count increases, the model's ability to accurately recall specific information decreases. This isn't a hard cliff; it's
a gradient. But the implication is clear:

> **Find the smallest possible set of high-signal tokens that maximize the likelihood of the desired outcome.**

Every token in the context window competes for attention with every other token. Low-value tokens actively degrade
performance by diluting the model's focus. Context engineering is the discipline of **maximizing signal density**.

---

## System Prompt Design

System prompts set the agent's behavioral frame. Effective prompts operate at the **right altitude** — neither so
specific that they become brittle, nor so vague that the model fills in assumptions.

**Guidelines**:

- Organize into distinct sections using XML tags or Markdown headers
- Strive for minimal information that fully outlines expected behavior
- Start with minimal prompts on capable models, then iterate based on failure modes
- Use examples instead of exhaustive edge-case lists — for an LLM, examples are the "pictures worth a thousand words"

---

## Tool Design as Context Engineering

Tools define the agent-environment contract. Every tool definition consumes context tokens. Poorly designed tools waste
the attention budget in two ways:

1. **Ambiguous descriptions** force the model to reason about which tool to use, consuming thinking tokens
2. **Overlapping functionality** creates decision paralysis — if a human engineer can't definitively say which tool to
   use, the model can't either

Effective tools are **self-contained, robust to error, and unambiguous** about their intended use.

---

## Just-in-Time Context

Rather than pre-loading all potentially relevant information, effective agents maintain **lightweight identifiers**
(file paths, stored queries, URLs) and dynamically load data at runtime using tools.

This mirrors human cognition: we don't memorize entire codebases. We externalize information through file systems,
bookmarks, and search tools, retrieving what we need when we need it.

### Progressive Disclosure

Autonomous data retrieval enables **incremental discovery**:

- File sizes suggest complexity
- Naming conventions hint at purpose
- Timestamps proxy for relevance
- Directory structure reveals architecture

The agent assembles understanding layer by layer, maintaining only what's necessary in working memory. This is more
context-efficient than dumping everything upfront.

### Hybrid Strategy

The optimal approach combines:

- **Pre-computed retrieval** for known-important context (like `CLAUDE.md` files loaded at startup)
- **Autonomous exploration** via tools for just-in-time discovery (like `glob` and `grep` for file search)

---

## Long-Horizon Techniques

![Long-Horizon Context Strategies](/docs/images/harness-context-strategies.svg)

For agents that operate over many turns, three strategies manage context growth:

### 1. Compaction

Summarize the conversation near context limits and reinitialize with the summary. The agent continues with compressed
context plus recently accessed files.

**Implementation guidance**:

1. Start by **maximizing recall** — ensure the compaction prompt captures every relevant piece of information
2. Then iterate to **improve precision** — eliminate redundant tool outputs and messages
3. Preserve architectural decisions, unresolved bugs, and implementation details
4. Discard redundant tool outputs and routine messages

**Tool result clearing** is the lightest-touch form of compaction — clearing large tool outputs that have already been
processed, without summarizing the full conversation.

### 2. Structured Note-Taking

Agents write notes **persisted outside the context window**, retrievable in later sessions:

- To-do lists tracking remaining work
- Progress files documenting completed features
- Architecture decision records explaining design choices

After a context reset, the agent reads its prior notes and continues seamlessly. This enables long-horizon strategies
that would be impossible when keeping all information inside the context window.

The key insight: **the best context management externalizes information rather than trying to fit everything in the
window.** Files on disk are lossless, always available, and don't consume attention budget until explicitly read.

### 3. Sub-Agent Architecture

Rather than one agent maintaining project-wide state, specialized sub-agents handle focused tasks with **clean context
windows**:

- The main agent coordinates high-level planning
- Sub-agents perform deep technical work or research
- Each sub-agent returns a condensed summary (typically 1,000–2,000 tokens) from potentially tens of thousands of tokens
  explored

This achieves **clear separation of concerns** — detailed search context remains isolated within sub-agents, while the
lead agent focuses on synthesizing results.

---

## Strategy Selection

| Strategy          | Best For                                                | Trade-off                             |
| ----------------- | ------------------------------------------------------- | ------------------------------------- |
| **Compaction**    | Extensive back-and-forth conversations                  | Information loss during summarization |
| **Note-taking**   | Iterative development with clear milestones             | Requires structured file conventions  |
| **Sub-agents**    | Complex research and analysis with parallel exploration | Coordination overhead, token cost     |
| **Tool clearing** | Large tool outputs that have been fully processed       | Safest; minimal information loss      |

These strategies compose: a well-engineered harness uses compaction for conversation history, note-taking for
cross-session state, sub-agents for deep research, and tool clearing for routine maintenance — each applied where it's
most effective.

---

## The Principle

Context engineering represents a **fundamental shift** in how we build with LLMs. The guiding principle remains
consistent across all approaches:

> Identify the minimal set of high-signal tokens that maximize the desired outcome.

As models improve, the context window grows and attention quality increases. But the requirement for treating context as
a **precious, finite resource** persists — it remains central to building reliable, effective agents.

---

## Source

[Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
— Anthropic, 2026.
