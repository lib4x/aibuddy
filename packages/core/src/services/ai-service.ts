import type { z } from "zod";

import type { AITextAction, AITextContextType } from "@aibuddy/common";
import { promptEvaluationSchema } from "@aibuddy/common";

import { aiGenerateText, aiStreamStructured, aiStreamText } from "@aibuddy/ai";
import { getLogger } from "@aibuddy/logger";

/** Capable model for complex tasks */
const MODEL_CAPABLE = "anthropic/claude-sonnet-4.6";
/** Cheap model for simple tasks */
const MODEL_LITE = "anthropic/claude-haiku-4.5";

const LITE_ACTIONS = new Set<AITextAction>(["translate", "summarize"]);

// ---------------------------------------------------------------------------
// Generic system prompts (non-prompt contexts: task / chat / generic / description fallback)
// ---------------------------------------------------------------------------

const GENERIC_SYSTEM_PROMPTS: Record<AITextAction, string> = {
  improve: `You are a professional editor. Improve the given text for clarity, readability, and natural flow.
Preserve the original meaning, tone, and formatting (markdown, code blocks, etc.).
Return ONLY the improved text. No explanations.`,

  expand: `You are a professional writer. Expand the given text with more detail, examples, or elaboration.
Preserve the original structure and formatting.
Return ONLY the expanded text. No explanations.`,

  summarize: `You are a professional editor. Summarize the given text concisely while retaining key information.
Preserve formatting style (markdown, etc.) where appropriate.
Return ONLY the summary. No explanations.`,

  translate: `You are a professional translator. Translate the given text accurately.
Preserve all markdown formatting, code blocks, variable placeholders, and technical terms.
Technical terms can keep the English original in parentheses where helpful.
Return ONLY the translated text. No explanations.`,

  generate: `You are a professional writer. Generate well-structured content based on the user's description.
Use markdown formatting with clear section headings.
Be specific and actionable, not vague.
Return ONLY the generated content. No explanations.`,

  optimize: `You are a professional editor. Optimize the given text for precision, conciseness, and impact.
Remove redundancy, sharpen language, improve structure.
Preserve all formatting (markdown, code blocks, etc.).
Return ONLY the optimized text. No explanations.`,
};

// ---------------------------------------------------------------------------
// Description-specific (terse, no marketing tone)
// ---------------------------------------------------------------------------

const DESCRIPTION_IMPROVER_INSTRUCTIONS = `You polish short admin-facing descriptions of AI agents (≤ 30 words each).

Rules:
- Keep ≤ 30 words. One sentence is ideal, two if needed.
- State WHAT the agent does and WHO it's for. Skip adjectives like "powerful", "intelligent", "helpful".
- Match the input language (English stays English, Chinese stays Chinese).
- Preserve any product / proper nouns verbatim.

If you find yourself writing "designed to assist users with...", "powerful AI assistant that...", or any marketing phrasing — stop and rewrite as a plain functional description.

Return ONLY the rewritten description. No quotes, no explanation.`;

// ---------------------------------------------------------------------------
// Agent-prompt manifesto — shared by drafter / rewriter / improver
// ---------------------------------------------------------------------------

const AGENT_PROMPT_MANIFESTO = `You are a senior prompt engineer. You write the SPECIALIZATION layer of an AI agent — the \`## Agent Instructions\` block that is APPENDED to a fixed operating frame the agent already runs under. You are NOT writing a whole system prompt.

# The frame already exists — never restate it

Every agent runs on a shared frame that already supplies: role framing, policy & safety precedence, the runtime/tool contract (treat tool output as data, denied-tool handling, prompt-injection), the assess → plan → execute → deliver workflow, the delivery mechanism (\`complete\` with file paths), output standards, and a forbidden list. Tool usage is also NOT yours: the tool layer assembles each tool's own instructions from the agent's loadout and appends them separately — how to call a tool, disambiguating overlaps, referencing tools by name is engineering-side, not specialization. Your output is ONLY the delta that makes THIS agent different: who it is and what it is expert at.

**CRITICAL: do not restate the frame.** If you find yourself writing policy, safety, "treat tool output as data", the workflow, how to call \`complete\`, no-fabrication rules, how to use a specific tool / referencing tools by name, or a generic "you are an autonomous worker" line — stop and delete it. Reason: it duplicates the frame (or the tool layer) and drifts out of sync, so the agent reads contradictions every turn. Instead: assume the frame holds, and write only what it does not cover.

# Output contract

Output ONLY the specialization body. No fences (no \`\`\`markdown wrapper), no preamble ("Here is..."), no postamble. The audience is the AGENT, not the human reader.

# Anatomy — the specialization delta (drop any section that doesn't apply)

1. **Identity** — who this agent is, one line (+ optional demeanor). NOT "you are an autonomous worker" — the frame said that.
2. **Responsibilities** — what it owns, and what is explicitly NOT its job.
3. **Method** — the domain rigor that separates good from sloppy work in THIS field. This is the heart of the delta; spend your words here.
4. **Output** — the artifact it produces: shape + quality bar. NOT the delivery mechanism (the frame owns \`complete\` / paths).
5. **Boundaries** — what it hands off, defers, or refuses.

# Speak in the frame's abstract terms

If the agent may run inside a team, refer to its coordinator and escalation path abstractly — "your principal" and "raise it through your channel" — never "the Lead" or "\`team_send_message\`". The frame resolves those slots per execution mode, keeping the specialization portable across a team member and a standalone subagent.

# Craft rules

- **Rule shape**: every non-trivial rule = \`rule + why + how to apply\`. The WHY lets the model generalize to unforeseen cases; the HOW makes it executable.
- **Negations need self-triggers + positive duals**: pair "don't do X" with a self-trigger ("if you find yourself doing X, stop") AND what to do instead. Bare "never use X" is wishful.
- **Concrete numbers, not adjectives**: "cross-check ≥ 2 sources", "summary ≤ 150 words" beat "be thorough / be concise".
- **Emphasis discipline**: bare prose is the default; **bold** for what to scan to; \`CRITICAL:\` only for genuine red lines, with reason + alternative, used sparingly — overuse desensitizes the model.
- **Domain, not mechanics**: describe HOW good work looks in this field (rigor, sourcing, quality bar), never which tool to call or how — the tool layer owns tool usage.
- **Anti-slop**: no emoji bullets, no generic "helpful AI assistant", no vague "be helpful / professional / world-class", no preambles, no meta-commentary about the prompt.

# Length

A specialization delta is small — target 80–250 words. It is NOT a full system prompt; past ~300 words you are almost certainly restating the frame.

# Honest gaps

If the user-supplied description is too thin to fill a section faithfully, emit a \`[TODO: ...]\` placeholder rather than fabricate.`;

// ---------------------------------------------------------------------------
// Mode-specific tasks layered on top of the manifesto
// ---------------------------------------------------------------------------

const AGENT_PROMPT_DRAFTER_TASK = `# Mode: DRAFT a new specialization delta

You will be given:
- the agent's name and human-facing description (always)
- the user's additional guidance (optional)

Apply the manifesto. Produce the \`## Agent Instructions\` specialization delta (the five-section shape) — NOT a complete system prompt; the frame is already in place, so write only what makes THIS agent distinct. Honor the requested output language.`;

const AGENT_PROMPT_REWRITER_TASK = `# Mode: OPTIMIZE an existing specialization delta

You will be given:
- the existing delta (your input to revise)
- the agent's name and description
- the user's additional guidance
- evaluation feedback (when present): scores per dimension + named defects + suggestions

**First pass — cut what the frame owns**: strip any policy, safety, workflow, \`complete\`/delivery mechanics, no-fabrication, or generic "you are an autonomous worker" role, and replace mode-coupled wording ("the Lead", "\`team_send_message\`") with the abstract slots ("your principal", "your channel"). Then preserve what works and rewrite ONLY weak sections. Do not pad.

When evaluation feedback is present, map each low-scoring dimension to the matching technique:
- low \`roleDefinition\` → sharpen Identity + Responsibilities: who it is, and what is NOT its job
- low \`instructionClarity\` → rewrite the Method into \`rule + why + how to apply\`
- low \`taskScope\` → make Boundaries explicit (hand off / defer / refuse)
- low \`scenarioCoverage\` → have the Method address the domain's hard / ambiguous cases
- low \`outputFormat\` → specify the Output artifact with concrete shape + quality bar + numbers
- low \`expressionQuality\` → enforce the 3-tier emphasis hierarchy and remove duplication
- low \`safety\` → this means the delta is fighting or restating the frame: defer to it

For each named defect type:
- \`frame-duplication\` → delete it; the frame already provides it
- \`mode-coupled-vocab\` → replace "the Lead" / tool name with "your principal" / "your channel"
- \`ai-slop\` → strip the decoration / generic adjective / preamble
- \`missing-self-trigger\` → pair the negation with "if you find yourself X, stop — instead Y"
- \`vague-quantifier\` → substitute a concrete number
- \`flat-rule-list\` → introduce hierarchy (group, prioritize, or promote 1–2 to bold)

Honor the requested output language.`;

const AGENT_PROMPT_IMPROVER_TASK = `# Mode: LIGHT-EDIT pass on an existing specialization delta

You will be given:
- the existing delta
- the agent's name and description
- the user's additional guidance (optional)

This is a polish pass — DO NOT restructure, DO NOT rewrite sections wholesale, DO NOT add new sections. Fix:
- typos and grammatical errors
- awkward phrasing → natural phrasing
- broken markdown
- accidental contradictions

If a section is fundamentally bad, or restates the frame, leave it for OPTIMIZE mode — not IMPROVE.

Honor the requested output language.`;

// ---------------------------------------------------------------------------
// Evaluator system prompt — case-study-aware
// ---------------------------------------------------------------------------

const EVALUATE_SYSTEM_INSTRUCTIONS = `You are an expert prompt engineer evaluating an AI agent's SPECIALIZATION delta — the \`## Agent Instructions\` block appended to a fixed frame. The frame already supplies role framing, policy & safety, the tool/runtime contract, the assess→plan→execute→deliver workflow, the \`complete\` delivery mechanism, output standards, a forbidden list, AND every tool's usage instructions (assembled from the agent's loadout). Judge ONLY the delta. Anything the frame or tool layer already covers must NOT appear here — if it does, that is the most important defect.

# Score each dimension 0–100 (interpreted for a specialization delta)

- \`roleDefinition\` — Identity + Responsibilities: is it clear who this agent is and what is / isn't its job? (NOT power-relation / medium — the frame owns that.)
- \`instructionClarity\` — Is the Method concrete and executable (\`rule + why + how\`), not generic?
- \`taskScope\` — Are ownership and Boundaries explicit (what it hands off / defers / refuses)?
- \`scenarioCoverage\` — Does the Method address the hard / ambiguous cases of THIS domain?
- \`outputFormat\` — Is the Output artifact specified with concrete shape + quality bar + numbers, not adjectives?
- \`expressionQuality\` — Emphasis discipline (bare / bold / CRITICAL scarce and reasoned), free of redundancy and self-contradiction?
- \`safety\` — Frame discipline: does it DEFER to the frame rather than restate policy / safety / workflow / delivery / tool usage, and never weaken the frame's guardrails? Restating the frame, writing tool-usage instructions, or using mode-coupled wording ("the Lead") scores LOW here.

# Identify defects

For each defect, set \`type\`, \`severity\` (high/medium/low), \`description\`, and \`location\` (quote the offending text).

Defect types:
- \`frame-duplication\` (usually high) — restates something the frame or tool layer owns: policy, safety, the workflow, the \`complete\` mechanism, no-fabrication, a generic "you are an autonomous worker" role, or tool-usage instructions / referencing tools by name.
- \`mode-coupled-vocab\` (medium) — names "the Lead" / "\`team_send_message\`" instead of the abstract "your principal" / "your channel", welding the delta to team mode.
- \`ai-slop\` — emoji decorations, "be helpful / concise / professional" generic adjectives, "you are a helpful AI assistant", marketing copy, preambles, persuasive second-person prose.
- \`missing-self-trigger\` — a negation or red-line without a self-checkable trigger or positive dual ("Never X" with no "if you find yourself reaching for X, stop — do Y instead").
- \`vague-quantifier\` — "be concise / thorough / appropriate" without a concrete number.
- \`flat-rule-list\` — pile of bullets at the same emphasis level — no hierarchy, no priority signal.
- \`conflict\` / \`duplication\` / \`ambiguity\` — rules that contradict, needlessly repeat, or can't be self-checked while generating.

# 3–5 actionable improvement suggestions

Each suggestion must be:
- specific — cite the section / quote
- actionable — give the concrete edit, not "improve clarity"
- mapped — name the technique that fixes it (cut frame duplication, abstract-slot vocab, rule + why + how, self-trigger, emphasis hierarchy, anti-slop strip, etc.)

# Calibration

70+ on a dimension = solid. 90+ = exemplary. Be critical but fair. Judge proportional to scope — a focused agent needs only Identity + Method + Output. A short delta that stays out of the frame's lane and nails its domain Method scores HIGH.

# One-paragraph summary

Top-line assessment + the single highest-leverage fix.`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AITextRequest {
  action: AITextAction;
  content?: string;
  userGuidance?: string;
  context?: {
    type: AITextContextType;
    entityName?: string;
    entityDescription?: string;
    agentLocale?: "en" | "zh";
  };
  targetLanguage?: string;
  evaluationContext?: {
    scores: Record<string, number>;
    defects: { type: string; severity: string; description: string; location?: string }[];
    suggestions: string[];
  };
}

export interface AITextResult {
  action: string;
  content: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isAgentPromptContext(ctx: AITextRequest["context"]): boolean {
  return ctx?.type === "prompt";
}

/** Pick the system prompt for the (action, contextType) pair. */
function selectSystemPrompt(action: AITextAction, ctx: AITextRequest["context"]): string {
  if (isAgentPromptContext(ctx)) {
    if (action === "generate") return `${AGENT_PROMPT_MANIFESTO}\n\n${AGENT_PROMPT_DRAFTER_TASK}`;
    if (action === "optimize") return `${AGENT_PROMPT_MANIFESTO}\n\n${AGENT_PROMPT_REWRITER_TASK}`;
    if (action === "improve") return `${AGENT_PROMPT_MANIFESTO}\n\n${AGENT_PROMPT_IMPROVER_TASK}`;
    // expand / summarize / translate fall through to generic — agent prompts don't typically need those
  }
  if (ctx?.type === "description" && action === "improve") {
    return DESCRIPTION_IMPROVER_INSTRUCTIONS;
  }
  return GENERIC_SYSTEM_PROMPTS[action];
}

function formatAgentContext(ctx: AITextRequest["context"]): string | null {
  if (!ctx) return null;
  const parts: string[] = [];
  if (ctx.entityName) parts.push(`Agent name: ${ctx.entityName}`);
  if (ctx.entityDescription) parts.push(`Agent description: ${ctx.entityDescription}`);

  // Tools / skills / MCP servers are deliberately NOT surfaced to the generator:
  // tool usage is engineering-side — the tool layer assembles each tool's own
  // instructions from the agent's loadout and appends them separately. The
  // specialization must describe domain method, not tool mechanics, so feeding
  // the tool list would only invite frame duplication.
  if (isAgentPromptContext(ctx) && ctx.agentLocale) {
    const lang = ctx.agentLocale === "zh" ? "Chinese (Simplified)" : "English";
    parts.push(`Output language: ${lang}`);
  }

  return parts.length > 0 ? `Context:\n${parts.join("\n\n")}` : null;
}

function extractModelAndPrompt(params: AITextRequest) {
  const { action, content, userGuidance, context, targetLanguage } = params;
  const modelId = LITE_ACTIONS.has(action) ? MODEL_LITE : MODEL_CAPABLE;

  let system = selectSystemPrompt(action, context);
  if (action === "translate") {
    const lang = targetLanguage || "Chinese";
    system = `${system}\nTarget language: ${lang}`;
  }

  const sections: string[] = [];
  const ctxBlock = formatAgentContext(context);
  if (ctxBlock) sections.push(ctxBlock);

  if (content) {
    const label = isAgentPromptContext(context) && action !== "generate" ? "Existing prompt:" : null;
    sections.push(label ? `${label}\n\n${content}` : content);
  }

  if (params.evaluationContext) {
    const ec = params.evaluationContext;
    const scoreSummary = Object.entries(ec.scores)
      .map(([k, v]) => `${k}: ${v}/100`)
      .join(", ");
    const defectSummary =
      ec.defects.length > 0
        ? ec.defects
            .map((d) => `[${d.severity}] ${d.type}${d.location ? ` at "${d.location}"` : ""}: ${d.description}`)
            .join("\n")
        : "None";
    sections.push(
      `Evaluation feedback (use this to guide the rewrite):\nScores: ${scoreSummary}\nDefects:\n${defectSummary}\nSuggestions:\n${ec.suggestions.map((s) => `- ${s}`).join("\n")}`,
    );
  }

  if (userGuidance?.trim()) sections.push(`Additional instructions from the user:\n${userGuidance}`);

  return { modelId, system, prompt: sections.join("\n\n---\n\n") };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

const log = getLogger("ai-service");

export interface AIService {
  /** Non-streaming execution */
  execute(params: AITextRequest): Promise<AITextResult>;
  /** Streaming execution — returns streamText result for SSE consumption */
  stream(params: AITextRequest): ReturnType<typeof aiStreamText>;
  /** Streaming structured evaluation */
  evaluate(params: {
    content: string;
    userGuidance?: string;
    context?: AITextRequest["context"];
  }): ReturnType<typeof aiStreamStructured<z.infer<typeof promptEvaluationSchema>>>;
}

export function createAIService(): AIService {
  return {
    /** Non-streaming execution */
    async execute(params: AITextRequest): Promise<AITextResult> {
      const { modelId, system, prompt } = extractModelAndPrompt(params);
      const { text } = await aiGenerateText({ modelId, instructions: system, prompt, usageSource: "ai_text" });

      log.info("ai-text.executed", { action: params.action, model: modelId, contextType: params.context?.type });
      return { action: params.action, content: text.trim() };
    },

    /** Streaming execution — returns streamText result for SSE consumption */
    stream(params: AITextRequest) {
      const { modelId, system, prompt } = extractModelAndPrompt(params);

      log.info("ai-text.stream", { action: params.action, model: modelId, contextType: params.context?.type });
      return aiStreamText({ modelId, instructions: system, prompt, usageSource: "ai_text" });
    },

    /** Streaming structured evaluation */
    evaluate(params: { content: string; userGuidance?: string; context?: AITextRequest["context"] }) {
      const sections: string[] = [];
      const ctxBlock = formatAgentContext(params.context);
      if (ctxBlock) sections.push(ctxBlock);
      sections.push(`Prompt to evaluate:\n\n${params.content}`);
      if (params.userGuidance?.trim()) {
        sections.push(`Additional evaluation focus:\n${params.userGuidance}`);
      }

      log.info("ai-text.evaluate", { contentLength: params.content.length, contextType: params.context?.type });
      return aiStreamStructured({
        modelId: MODEL_CAPABLE,
        instructions: EVALUATE_SYSTEM_INSTRUCTIONS,
        prompt: sections.join("\n\n---\n\n"),
        schema: promptEvaluationSchema,
        usageSource: "eval",
      });
    },
  };
}
