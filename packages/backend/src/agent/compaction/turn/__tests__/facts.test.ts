import type { FactEntry } from "@zapvol/common";
import { describe, expect, it } from "vitest";

import { appendFactsBlock, factTopics, mergeFacts, parseFactsBlock } from "../facts";

const entry = (over: Partial<FactEntry>): FactEntry => ({
  category: "finding",
  topic: "t",
  confidence: "reported",
  statement: "s",
  assistantId: "a1",
  ...over,
});

describe("parseFactsBlock", () => {
  it("parses well-formed lines and stamps assistantId (LLM never emits it)", () => {
    const text = `<facts>
ruled_out | smtp-nodemailer | verified | SMTP via nodemailer failed auth (535 5.7.8)
decision | db-choice | verified | use Postgres 16
finding | rate-limit | reported | API limit is 100 req/min
</facts>`;
    const out = parseFactsBlock(text, "a7");
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({
      category: "ruled_out",
      topic: "smtp-nodemailer",
      confidence: "verified",
      statement: "SMTP via nodemailer failed auth (535 5.7.8)",
      assistantId: "a7",
    });
    expect(out.every((e) => e.assistantId === "a7")).toBe(true);
  });

  it("no <facts> block → []", () => {
    expect(parseFactsBlock("<summary>nothing here</summary>", "a1")).toEqual([]);
  });

  it("empty block → []", () => {
    expect(parseFactsBlock("<facts></facts>", "a1")).toEqual([]);
  });

  it("skips lines that lack a valid category / topic / statement", () => {
    const text = `<facts>
not a facts line
unknown_cat | x | verified | nope
decision |  | verified | empty topic
decision | empty-stmt | verified |
constraint | offline | verified | must work offline
</facts>`;
    const out = parseFactsBlock(text, "a1");
    expect(out).toHaveLength(1);
    expect(out[0].topic).toBe("offline");
  });

  it("3-field line (confidence omitted) → reported, full statement kept (never drop an entry)", () => {
    const out = parseFactsBlock(`<facts>\nruled_out | retry-loop | retrying timed out after 3 attempts\n</facts>`, "a1");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ category: "ruled_out", confidence: "reported", statement: "retrying timed out after 3 attempts" });
  });

  it("4 fields with an invalid confidence token → reported, statement is field 4", () => {
    const out = parseFactsBlock(`<facts>\nfinding | x | bogus | the value\n</facts>`, "a1");
    expect(out[0].confidence).toBe("reported");
    expect(out[0].statement).toBe("the value");
  });

  it("preserves inner pipes in the statement", () => {
    const out = parseFactsBlock(`<facts>\nfinding | cmd | reported | ran: a | b | c\n</facts>`, "a1");
    expect(out[0].statement).toBe("ran: a | b | c");
  });

  it("tolerates a leading markdown bullet", () => {
    const out = parseFactsBlock(`<facts>\n- decision | x | verified | y\n</facts>`, "a1");
    expect(out).toHaveLength(1);
    expect(out[0].category).toBe("decision");
  });
});

describe("mergeFacts", () => {
  it("superseding categories (decision/constraint/finding) dedupe by topic, recency wins, in place", () => {
    const prev = [entry({ category: "decision", topic: "db", statement: "Postgres", assistantId: "a1" })];
    const next = [entry({ category: "decision", topic: "db", statement: "SQLite", assistantId: "a9" })];
    const out = mergeFacts(prev, next);
    expect(out).toHaveLength(1);
    expect(out[0].statement).toBe("SQLite");
    expect(out[0].assistantId).toBe("a9");
  });

  it("topic match is case-insensitive for superseding", () => {
    const prev = [entry({ category: "constraint", topic: "Auth", statement: "old" })];
    const next = [entry({ category: "constraint", topic: "auth", statement: "new" })];
    expect(mergeFacts(prev, next)).toHaveLength(1);
  });

  it("append-only category (ruled_out) keeps every distinct entry", () => {
    const prev = [entry({ category: "ruled_out", topic: "smtp", statement: "auth failed 535" })];
    const next = [
      entry({ category: "ruled_out", topic: "smtp", statement: "TLS handshake failed" }), // same topic, DIFFERENT failure
      entry({ category: "ruled_out", topic: "approach-x", statement: "failed: timeout" }),
    ];
    const out = mergeFacts(prev, next);
    expect(out).toHaveLength(3);
    expect(out.filter((e) => e.category === "ruled_out")).toHaveLength(3);
  });

  it("append-only drops an EXACT duplicate (idempotency guard)", () => {
    const e = entry({ category: "ruled_out", topic: "smtp", statement: "auth failed 535" });
    expect(mergeFacts([e], [{ ...e, assistantId: "a2" }])).toHaveLength(1);
  });

  it("does not mutate the inputs", () => {
    const prev = [entry({ category: "decision", topic: "db", statement: "Postgres" })];
    const next = [entry({ category: "decision", topic: "db", statement: "SQLite" })];
    mergeFacts(prev, next);
    expect(prev[0].statement).toBe("Postgres");
  });
});

describe("factTopics", () => {
  it("returns distinct category:topic keys in order (for read-only key alignment)", () => {
    const out = factTopics([
      entry({ category: "decision", topic: "db" }),
      entry({ category: "constraint", topic: "send-rate" }),
      entry({ category: "decision", topic: "db" }), // dup → collapsed
    ]);
    expect(out).toEqual(["decision:db", "constraint:send-rate"]);
  });
});

describe("appendFactsBlock", () => {
  it("empty facts → no-op", () => {
    const sections: string[] = [];
    appendFactsBlock(sections, []);
    expect(sections).toEqual([]);
  });

  it("groups by category (decisions before facts), tags non-verified, anchors view_turn", () => {
    const sections: string[] = [];
    appendFactsBlock(sections, [
      entry({ category: "finding", topic: "rl", confidence: "reported", statement: "100/min", assistantId: "a3" }),
      entry({ category: "decision", topic: "db", confidence: "verified", statement: "use Postgres", assistantId: "a1" }),
    ]);
    const text = sections.join("\n");
    // decisions section precedes findings section
    expect(text.indexOf("### Decisions")).toBeLessThan(text.indexOf("### Findings"));
    // verified renders plain, reported carries a tag
    expect(text).toContain("- use Postgres (view_turn(a1))");
    expect(text).toContain("- 100/min [reported] (view_turn(a3))");
  });
});
