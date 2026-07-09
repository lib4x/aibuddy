import { describe, expect, it } from "vitest";

import { emitHeartbeatsUntil } from "../tool-heartbeat";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("emitHeartbeatsUntil", () => {
  it("yields no heartbeat when work settles before the first interval", async () => {
    const beats: number[] = [];
    for await (const b of emitHeartbeatsUntil(delay(5), () => beats.length, 50)) beats.push(b);
    expect(beats).toEqual([]);
  });

  it("yields heartbeats while work is pending, then stops when it settles", async () => {
    let n = 0;
    const beats: number[] = [];
    // ~4 intervals fit in an 85ms window; assert a jitter-tolerant range.
    for await (const b of emitHeartbeatsUntil(delay(85), () => ++n, 20)) beats.push(b);
    expect(beats.length).toBeGreaterThanOrEqual(2);
    expect(beats.length).toBeLessThanOrEqual(6);
    // Heartbeats come from makeBeat(), never from work's resolved value.
    expect(beats).toEqual(Array.from({ length: beats.length }, (_, i) => i + 1));
  });

  it("completes without throwing when work rejects — caller re-awaits for the error", async () => {
    const work = Promise.reject(new Error("boom"));
    const beats: string[] = [];
    await expect(
      (async () => {
        for await (const b of emitHeartbeatsUntil(work, () => "beat", 20)) beats.push(b);
      })(),
    ).resolves.toBeUndefined();
    expect(beats).toEqual([]);
    // The helper swallows the outcome only to mark completion; the rejection is still observable.
    await expect(work).rejects.toThrow("boom");
  });
});
