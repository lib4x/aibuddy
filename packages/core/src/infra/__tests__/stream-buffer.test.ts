/**
 * In-memory StreamBuffer — the desktop resume path. Locks the race-sensitive
 * semantics: replay-then-live has no gap/dup, resume attaches mid-flight, and a
 * completed / unknown turn classifies correctly.
 */

import { describe, expect, it } from "vitest";

import { createInMemoryStreamBuffer } from "../stream-buffer";

/** A source stream with a handle to push chunks + end it on demand. */
function controllableSource() {
  let ctrl!: ReadableStreamDefaultController<string>;
  const stream = new ReadableStream<string>({
    start(c) {
      ctrl = c;
    },
  });
  return {
    stream,
    push: (s: string) => ctrl.enqueue(s),
    end: () => ctrl.close(),
  };
}

/** Drain a readable to completion into an array. */
async function drain(stream: ReadableStream<string>): Promise<string[]> {
  const out: string[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(value);
  }
  return out;
}

/** Yield so queued microtasks (buffer's producer loop) run. */
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createInMemoryStreamBuffer", () => {
  it("read() replays buffered chunks then streams live until terminal", async () => {
    const buffer = createInMemoryStreamBuffer();
    const src = controllableSource();
    void buffer.produce("t1", src.stream);

    src.push("a");
    src.push("b");
    await tick(); // let the producer log a, b

    // Consumer attaches AFTER a,b were produced — must still receive them (replay).
    const collected = drain(buffer.read("t1"));

    src.push("c");
    src.end();

    expect(await collected).toEqual(["a", "b", "c"]);
  });

  it("a consumer attached before any chunk receives the whole live stream", async () => {
    const buffer = createInMemoryStreamBuffer();
    const src = controllableSource();
    void buffer.produce("t1", src.stream);

    const collected = drain(buffer.read("t1"));
    await tick();
    src.push("x");
    src.push("y");
    src.end();

    expect(await collected).toEqual(["x", "y"]);
  });

  it("resume() replays backfill and continues live while running", async () => {
    const buffer = createInMemoryStreamBuffer();
    const src = controllableSource();
    void buffer.produce("t1", src.stream);
    src.push("1");
    await tick();

    expect(await buffer.getStatus("t1")).toBe("active");
    const resumed = await buffer.resume("t1");
    expect(resumed).not.toBeNull();

    const collected = drain(resumed!);
    src.push("2");
    src.end();
    expect(await collected).toEqual(["1", "2"]);
  });

  it("resume() → null once done, undefined when unknown", async () => {
    const buffer = createInMemoryStreamBuffer();
    expect(await buffer.resume("missing")).toBeUndefined();
    expect(await buffer.getStatus("missing")).toBe("not_found");

    const src = controllableSource();
    await buffer.produce("t1", (src.push("only"), src.end(), src.stream));
    expect(await buffer.getStatus("t1")).toBe("done");
    expect(await buffer.resume("t1")).toBeNull();
  });

  it("reset() drops a prior turn so the next consumer can't replay it", async () => {
    const buffer = createInMemoryStreamBuffer();
    const src = controllableSource();
    await buffer.produce("t1", (src.push("old"), src.end(), src.stream));
    expect(await buffer.getStatus("t1")).toBe("done");

    await buffer.reset("t1");
    expect(await buffer.getStatus("t1")).toBe("not_found");
    expect(await buffer.resume("t1")).toBeUndefined();
  });
});
