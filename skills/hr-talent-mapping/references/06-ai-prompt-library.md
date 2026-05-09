# 06 — AI Prompt Library for Mapping Prep

Copy a prompt template → replace content in `[brackets]` → run it against your LLM of choice → organize the output → use
the talking points in your call.

## Usage Principles

- **Human–AI collaboration, not AI replacement.** Use prompts to generate talking points. As the consultant, you
  exercise judgment on how much to share and how to frame it in real time.
- **Information is for getting the other person talking.** You say one line, they say three. That is correct use.
- **Tentative language for LOW-confidence items.** "I heard…" / "Not sure if this is accurate…" lets the candidate
  confirm or correct — and correction promotes the item to HIGH confidence.
- **Post-call notes > pre-call prep.** What the candidate adds or corrects on the call is your real exclusive
  information source. Document immediately.

> **Note on the "to be verified" tag inside the prompts below:** the templates instruct the LLM to mark uncertain items
> as `to be verified`. When you transfer these into the evaluation document, treat any `to be verified` item as **LOW
> confidence** per the Output Format section in `../SKILL.md`. Once corrected by a candidate, promote to HIGH.

---

## All-in-One Prompt — Full Talking Points (Covers All Five Sources)

**Best for:** Rapid pre-call preparation when you want a single, coherent set of talking points covering all five
information sources at once.

```
I am a headhunting consultant and will be contacting a [target role — e.g., R&D Director /
Marketing Director / Sales Director] at [target company]. Please help me organize information
about this company and industry from the following five directions, and at the end generate
500-word talking points for a natural first-phone conversation:

1. High-quality job opportunity: What real open positions for [target role] are currently
   available at [target company] or in the same industry? What are the likely reasons for
   the opening, and what internal background might be relevant?

2. Industry trends: From 2024 to 2026, what are the core technology evolutions, benchmark
   company strategic shifts, new product launches, industry hierarchy dynamics, and
   competitive landscape in [industry name], and how do they impact [target role]?

3. Industry gossip and insider information: What non-public recent dynamics exist at
   [target company] or in the industry — layoffs, executive arrivals, job moves, internal
   management changes, team culture, leadership style?

4. Compensation and benefits benchmarking: What are the compensation ranges (base, bonus,
   equity) for [target role] in [industry], broken down by company type?

5. Career development paths: What are the typical promotion paths, required core
   competencies, market demand trends, and career planning advice for [target role]
   in [industry]?

Output requirements:
1. For each direction, provide 2–3 sentences that can be naturally introduced in a phone
   call (starting with "I understand that…", "I heard…", "The market recently…").
2. Generate 500-word talking points at the end in a natural, insider-conversation style —
   not a recitation.
3. Note sources and recency. Mark uncertain items as "to be verified."
```

---

## Individual Prompt 1 — High-Quality Job Opportunity

```
I am a headhunting consultant with a [target role] opening at [target company], and I am
about to contact a potential candidate. Please help me prepare the following for natural
use in a phone call:

1. [Target company]'s current business setup and team situation in the [target role] area
   (based on public information).
2. Likely reasons this role is open (business expansion, new project launch, personnel
   change) and how I can reference this naturally.
3. Selling points for the candidate (platform, growth potential, compensation competitiveness).
4. If this is a virtual opening (used to probe the market), help me design a plausible role
   background story that feels authentic to the candidate.

Output requirements:
1. Job introduction script (30–50 words, natural spoken language).
2. Three examples of scripts showing "I am close to this client."
3. Note which information is publicly verifiable and which is inferred (mark inferences
   as "to be verified").
```

---

## Individual Prompt 2A — Industry Trends and Technology Evolution

```
I am a headhunting consultant specializing in [industry name], about to contact a
[target role]. Please help me compile industry trend information for natural discussion
in a call:

1. Three core technology evolution directions in this industry from 2024 to 2026 (specific
   detail, not generic statements).
2. Technology route competition in sub-sectors (who is betting on which route? who got it
   right?).
3. Recent strategic moves and new product launches from benchmark companies.
4. Industry hierarchy — which company types or technology routes are considered premium?
   Which are seen as falling behind?

Output: Conversational language with an insider perspective. Note sources and recency.
Mark uncertain items as "to be verified."
```

---

## Individual Prompt 2B — Cross-Company Comparison

```
Compile recent developments at top companies in [industry name]:

1. Major moves by the top 5 companies in the past 6 months (funding, new products,
   strategic partnerships, executive changes).
2. Differences in each company's approach to [sub-sector].
3. Which company is aggressively expanding recently? Which is contracting? Why?
4. How does the industry talk about each company?

Output:
- Table comparison (for easy recall)
- 3–5 naturally phrased "industry news" talking points for a call
- Note sources and recency; mark uncertain items as "to be verified"
```

---

## Individual Prompt 3 — Industry Gossip and Insider Information

```
I am a headhunting consultant and need to understand internal dynamics at [target company]
or in [industry name] to trigger curiosity and sharing instinct in a call. Please help me
compile:

1. Layoff and expansion news
2. Executive arrivals and personnel changes
3. Hot talent movements
4. Internal management and team dynamics
5. Non-public information

Output requirements:
- Note source for each item
- Mark uncertain information as "to be verified"
- Generate 3–5 script examples for "dropping gossip to get the candidate to share"
```

---

## Individual Prompt 4 — Compensation and Benefits

```
I need compensation and benefits information for [target role] in [industry name] to share
naturally in a call while also probing the candidate's current package. Please compile:

1. Salary ranges (by company type: foreign / private / state-owned / startup)
2. Level differences
3. Equity incentive structures
4. Competitive benefits
5. Salary movement trends over the past year

Output requirements:
- Note source and recency for each item
- Use a table comparison
- Generate 3–5 naturally phrased "compensation and benefits" talking points for a call
```

---

## Individual Prompt 5 — Career Development Path

```
I need career development path information for [target role] in [industry name] to
demonstrate professional value in a call. Please compile:

1. Typical promotion path
2. What skills or experience are needed to advance to the next level from this role
3. Market demand trends
4. Cross-industry possibilities
5. Career ceiling differences by company type

Output requirements:
- Conversational language
- 3–5 script examples that "demonstrate expertise and prompt the candidate to reflect on
  their own development"
- Note sources and recency
```

---

## Post-Call Synthesis Prompt — Turn Notes Into Assets

```
I just finished a Mapping call. Below are my raw notes:

[paste raw notes]

Please synthesize into:

1. Updated org chart nodes — which positions, names, and reporting lines are now confirmed?
   Which are new (not previously known)? Which remain blank?
2. Candidate evaluation — seniority signals (decision verbs vs. execution verbs; specific
   numbers cited vs. vague). Intent signals (substantive questions vs. surface questions;
   pull vs. push motivation).
3. Honeybee potential — does this person show any of the four honeybee selection signals
   (relationship, personality, motivation, role relevance)? If yes, what value exchange
   could I offer in the next touchpoint?
4. Follow-up — three next actions, ranked by priority, with a concrete opening line for
   the most important one.

Format as a structured document with clear headers. Flag any contradictions with prior
information I should verify.
```

---

## Prompt Customization Tips

- **Narrow your company list.** If you already know the top 5 target companies, name them explicitly in the prompt
  rather than asking for a ranking.
- **Layer prompts.** Use the All-in-One prompt for first pass; use the individual prompts to go deeper on whichever
  source the candidate responded to most.
- **Add candidate style.** Once you've had one call and know whether the candidate is a "venter," "gossip-lover," or
  "professional," add that to the next prompt so the talking points match their preferred style.
- **Keep a library of your own variants.** Every consultant ends up with personalized versions of these prompts after a
  few weeks. Save what works.
