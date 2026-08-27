import { zodSchema } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineTool } from "@aibuddy/tool";

describe("defineTool input schema", () => {
  it("accepts a top-level object", () => {
    expect(() =>
      defineTool({
        inputSchema: zodSchema(z.object({ query: z.string() })),
        execute: async () => ({}),
      }),
    ).not.toThrow();
  });

  it("rejects a top-level union at definition time", () => {
    expect(() =>
      defineTool({
        inputSchema: zodSchema(z.union([z.object({ query: z.string() }), z.object({ id: z.string() })])),
        execute: async () => ({}),
      }),
    ).toThrow('Tool input schemas must have top-level "type":"object"');
  });
});
