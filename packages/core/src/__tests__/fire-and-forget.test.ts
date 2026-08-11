/**
 * fireAndForget helper test —— common util `@aibuddy/common`,通过 backend vitest 跑
 * (common 包暂无 vitest setup,放 backend 的 __tests__ 内 + import @aibuddy/common)。
 */

import { describe, expect, it, vi } from "vitest";

import { fireAndForget } from "@aibuddy/common";

describe("fireAndForget", () => {
  it("Promise 失败时调用 onError,不抛", async () => {
    const onError = vi.fn();
    const err = new Error("boom");

    fireAndForget(Promise.reject(err), { onError, label: "test" });

    // 等 microtask 处理
    await new Promise((resolve) => setImmediate(resolve));

    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(err);
  });

  it("Promise 成功时不调用 onError", async () => {
    const onError = vi.fn();
    fireAndForget(Promise.resolve("ok"), { onError });
    await new Promise((resolve) => setImmediate(resolve));
    expect(onError).not.toHaveBeenCalled();
  });

  it("不提供 onError 时用 console.warn 兜底", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = new Error("no handler");

    fireAndForget(Promise.reject(err), { label: "unhandled" });
    await new Promise((resolve) => setImmediate(resolve));

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("fireAndForget [unhandled]"), err);
    warnSpy.mockRestore();
  });

  it("timeout 触发后调用 onError(超时算失败)", async () => {
    const onError = vi.fn();
    // 永远 pending 的 Promise
    const neverResolve = new Promise(() => {});

    fireAndForget(neverResolve, { onError, timeout: 30, label: "slow" });
    // 等超时 + microtask
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(onError).toHaveBeenCalledOnce();
    const arg = onError.mock.calls[0][0];
    expect(arg).toBeInstanceOf(Error);
    expect((arg as Error).message).toContain("Timeout after 30ms");
    expect((arg as Error).message).toContain("[slow]");
  });

  it("无 timeout 时永不超时", async () => {
    const onError = vi.fn();
    let resolved = false;
    const slowButResolved = new Promise<string>((resolve) =>
      setTimeout(() => {
        resolved = true;
        resolve("done");
      }, 30),
    );

    fireAndForget(slowButResolved, { onError });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(resolved).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it("onError 自己抛错也不污染 caller(吞掉)", async () => {
    const buggyOnError = vi.fn().mockImplementation(() => {
      throw new Error("onError handler crashed");
    });

    // 关键:fireAndForget 的契约是绝不打扰 caller。onError 抛错也应被吞。
    expect(() => {
      fireAndForget(Promise.reject(new Error("original")), { onError: buggyOnError });
    }).not.toThrow();

    await new Promise((resolve) => setImmediate(resolve));
    expect(buggyOnError).toHaveBeenCalledOnce();
    // 没有 unhandled rejection 泄漏
  });

  it("返回值是 void(不返回 Promise)", () => {
    const result: void = fireAndForget(Promise.resolve(), { onError: vi.fn() });
    expect(result).toBeUndefined();
  });
});
