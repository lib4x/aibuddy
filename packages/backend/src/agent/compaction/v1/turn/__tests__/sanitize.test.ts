/**
 * sanitizeForLLM unit tests.
 *
 * Hard invariant: `JSON.stringify(sanitizeForLLM(x))` MUST NOT throw, for
 * any input. The test inventory below covers every known stringify-killer.
 */

import { describe, expect, it } from "vitest";

import { sanitizeForLLM } from "../../../utils/sanitize";

describe("sanitizeForLLM", () => {
  it("primitives pass through unchanged", () => {
    expect(sanitizeForLLM(42)).toBe(42);
    expect(sanitizeForLLM("hello")).toBe("hello");
    expect(sanitizeForLLM(true)).toBe(true);
    expect(sanitizeForLLM(null)).toBe(null);
    expect(sanitizeForLLM(undefined)).toBe(undefined);
  });

  it("BigInt coerces to string", () => {
    const out = sanitizeForLLM(123n) as unknown;
    expect(out).toBe("123");
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it("direct circular reference is replaced with marker", () => {
    const obj: Record<string, unknown> = { a: 1 };
    obj.self = obj;

    const out = sanitizeForLLM(obj) as Record<string, unknown>;
    expect(out.a).toBe(1);
    expect(out.self).toEqual({ __sanitized: "circular" });
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it("transitive circular reference is broken at the second visit", () => {
    const a: Record<string, unknown> = { tag: "a" };
    const b: Record<string, unknown> = { tag: "b", a };
    a.b = b;

    const out = sanitizeForLLM(a) as Record<string, unknown>;
    expect((out.b as Record<string, unknown>).a).toEqual({ __sanitized: "circular" });
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it("strings longer than 50k chars truncate with marker", () => {
    const long = "x".repeat(60_000);
    const out = sanitizeForLLM(long) as string;
    expect(out.length).toBeLessThan(long.length);
    expect(out).toMatch(/…\[truncated \d+ chars\]$/);
    expect(out.startsWith("x".repeat(50_000))).toBe(true);
  });

  it("arrays longer than 1000 elements truncate with marker", () => {
    const arr = Array.from({ length: 1_500 }, (_, i) => i);
    const out = sanitizeForLLM(arr) as unknown[];
    expect(out.length).toBe(1_001); // 1000 + marker
    expect(out[1_000]).toEqual({ __sanitized: "truncated_array", droppedCount: 500 });
  });

  it("Date becomes ISO string", () => {
    const d = new Date("2026-01-01T00:00:00.000Z");
    expect(sanitizeForLLM(d)).toBe("2026-01-01T00:00:00.000Z");
  });

  it("Map / Set become metadata-only markers", () => {
    const m = new Map([["a", 1]]);
    const s = new Set([1, 2, 3]);
    expect(sanitizeForLLM(m)).toEqual({ __sanitized: "map", size: 1 });
    expect(sanitizeForLLM(s)).toEqual({ __sanitized: "set", size: 3 });
  });

  it("TypedArray / ArrayBuffer become byte-length markers", () => {
    const u8 = new Uint8Array([1, 2, 3, 4]);
    expect(sanitizeForLLM(u8)).toEqual({ __sanitized: "binary", byteLength: 4 });

    const buf = new ArrayBuffer(16);
    expect(sanitizeForLLM(buf)).toEqual({ __sanitized: "binary", byteLength: 16 });
  });

  it("functions and symbols become undefined and are dropped from objects", () => {
    const obj = { a: 1, b: () => 0, c: Symbol("x") };
    const out = sanitizeForLLM(obj) as Record<string, unknown>;
    expect(out).toEqual({ a: 1 });
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it("nested mixed payload survives JSON.stringify", () => {
    const payload: Record<string, unknown> = {
      bigInt: 99n,
      date: new Date("2026-06-04T12:00:00.000Z"),
      hugeString: "y".repeat(60_000),
      bigArray: Array.from({ length: 1_200 }, (_, i) => ({ idx: i })),
      bytes: new Uint8Array([0, 1, 2]),
      nested: { deeper: { even_deeper: { value: "leaf" } } },
    };
    payload.cycle = payload;

    const out = sanitizeForLLM(payload);
    expect(() => JSON.stringify(out)).not.toThrow();
  });
});
