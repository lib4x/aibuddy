import { describe, expect, it, vi } from "vitest";

import type { CompactionApplicationInput, CompactionProductionInput } from "@zapvol/common";

import { noopLogger, type Logger } from "../../logger";
import type { CompactionApplicationRepository } from "../../repositories/compaction-application-repository";
import type { CompactionProductionRepository } from "../../repositories/compaction-production-repository";
import { createCompactionAuditService, createNoopCompactionAuditService } from "../compaction-audit-service";

/** Mock Logger with `warn` spied; child returns self (recursive) — satisfies Logger interface. */
function makeMockLogger(warnSpy: ReturnType<typeof vi.fn>): Logger {
  // 用 noopLogger 做 base 避免 vi.fn() generic type 跟 Logger 方法签名不匹配的 TS 错误,
  // 然后只覆盖 warn。child 递归返回自己,让 audit service 内部 .child() 仍能 spy warn。
  const log: Logger = {
    ...noopLogger,
    warn: warnSpy as unknown as Logger["warn"],
    child: () => log,
  };
  return log;
}

function mockRepos() {
  const productionRepo = {
    record: vi.fn().mockResolvedValue("prod-id"),
    recordBatch: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn(),
    listByTask: vi.fn(),
    listByAssistant: vi.fn(),
    summarizeByTask: vi.fn(),
  } satisfies CompactionProductionRepository;
  const applicationRepo = {
    record: vi.fn().mockResolvedValue("app-id"),
    recordBatch: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn(),
    listByTask: vi.fn(),
    listByStep: vi.fn(),
    listByProduction: vi.fn(),
    summarizeByTask: vi.fn(),
  } satisfies CompactionApplicationRepository;
  return { productionRepo, applicationRepo };
}

function sampleProduction(overrides: Partial<CompactionProductionInput> = {}): CompactionProductionInput {
  return {
    taskId: "t1",
    productionType: "ct_llm_precompact",
    triggeredBy: "onToolCallFinish",
    toolCallId: "tc1",
    toolName: "read_file",
    rawSizeBytes: 5000,
    compactedSizeBytes: 500,
    ...overrides,
  };
}

function sampleApplication(overrides: Partial<CompactionApplicationInput> = {}): CompactionApplicationInput {
  return {
    taskId: "t1",
    applicationType: "step_cr_activate",
    triggeredBy: "stepCompactor",
    stepIndex: 3,
    phase: "phase_4_cr",
    seqInStep: 0,
    tokensBefore: 100000,
    tokensAfter: 90000,
    ...overrides,
  };
}

describe("CompactionAuditService — fire-and-forget contract", () => {
  it("record* 同步返回 void(不返回 Promise),不阻塞 caller", () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({ productionRepo, applicationRepo });

    // 关键:返回类型是 void,不是 Promise<...>
    const r1: void = svc.recordProduction(sampleProduction());
    const r2: void = svc.recordApplication(sampleApplication());
    expect(r1).toBeUndefined();
    expect(r2).toBeUndefined();
  });
});

describe("CompactionAuditService — batched flush", () => {
  it("满 batch size 立即 flush(超过阈值)", async () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 3,
      flushIntervalMs: 9999,
    });

    svc.recordProduction(sampleProduction());
    svc.recordProduction(sampleProduction());
    svc.recordProduction(sampleProduction()); // 达到 batch size 3 → 立即 flush
    // microtask 处理 fire-and-forget promise
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));

    expect(productionRepo.recordBatch).toHaveBeenCalledOnce();
    expect(productionRepo.recordBatch).toHaveBeenCalledWith(expect.arrayContaining([expect.any(Object)]));
    expect(productionRepo.recordBatch.mock.calls[0][0]).toHaveLength(3);
  });

  it("未到 batch size 时通过 timer 触发 flush", async () => {
    vi.useFakeTimers();
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 99,
      flushIntervalMs: 50,
    });

    svc.recordProduction(sampleProduction());
    expect(productionRepo.recordBatch).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(50);
    expect(productionRepo.recordBatch).toHaveBeenCalledOnce();
    expect(productionRepo.recordBatch.mock.calls[0][0]).toHaveLength(1);
    vi.useRealTimers();
  });

  it("production + application 并发独立 flush(close 强制)", async () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 99, // 大阈值,close 时一次性 flush
      flushIntervalMs: 9999,
    });

    svc.recordProduction(sampleProduction());
    svc.recordApplication(sampleApplication());
    svc.recordProduction(sampleProduction());

    await svc.close();

    // production / application 各自调一次 recordBatch,batch 内含全部
    expect(productionRepo.recordBatch).toHaveBeenCalledOnce();
    expect(productionRepo.recordBatch.mock.calls[0][0]).toHaveLength(2);
    expect(applicationRepo.recordBatch).toHaveBeenCalledOnce();
    expect(applicationRepo.recordBatch.mock.calls[0][0]).toHaveLength(1);
  });
});

describe("CompactionAuditService — graceful shutdown", () => {
  it("close 等 pending flush 完成并 final flush 一次", async () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 99,
      flushIntervalMs: 9999,
    });

    svc.recordProduction(sampleProduction());
    svc.recordApplication(sampleApplication());
    expect(productionRepo.recordBatch).not.toHaveBeenCalled();

    await svc.close();

    expect(productionRepo.recordBatch).toHaveBeenCalledOnce();
    expect(applicationRepo.recordBatch).toHaveBeenCalledOnce();
  });

  it("close 后 record 仍同步返回,但 buffer 不再 flush(无人收件)", async () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 2,
      flushIntervalMs: 9999,
    });

    await svc.close();

    // 关 service 后再 record:不应抛、不应阻塞
    expect(() => svc.recordProduction(sampleProduction())).not.toThrow();
    expect(() => svc.recordApplication(sampleApplication())).not.toThrow();
  });

  it("close 多次调用幂等", async () => {
    const { productionRepo, applicationRepo } = mockRepos();
    const svc = createCompactionAuditService({ productionRepo, applicationRepo });

    await svc.close();
    await svc.close(); // no-op,不抛
    await svc.close();
  });
});

describe("CompactionAuditService — failure isolation", () => {
  it("flush DB 写入失败不抛、不污染主流程(仅 log warn)", async () => {
    const { applicationRepo } = mockRepos();
    const productionRepo = {
      record: vi.fn(),
      recordBatch: vi.fn().mockRejectedValue(new Error("DB connection lost")),
      getById: vi.fn(),
      listByTask: vi.fn(),
      listByAssistant: vi.fn(),
      summarizeByTask: vi.fn(),
    } satisfies CompactionProductionRepository;

    const warnLog = vi.fn();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 1,
      flushIntervalMs: 9999,
      logger: makeMockLogger(warnLog),
    });

    svc.recordProduction(sampleProduction());
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    // record 调用本身没抛
    expect(productionRepo.recordBatch).toHaveBeenCalledOnce();
    // 失败被独立 log warn 捕获(safePromise 分别处理)
    expect(warnLog).toHaveBeenCalledWith("audit.production_flush_failed", expect.objectContaining({ count: 1 }));
  });

  it("safePromise 保证 production 失败不影响 application(独立写)", async () => {
    const productionRepo = {
      record: vi.fn(),
      recordBatch: vi.fn().mockRejectedValue(new Error("PG down")),
      getById: vi.fn(),
      listByTask: vi.fn(),
      listByAssistant: vi.fn(),
      summarizeByTask: vi.fn(),
    } satisfies CompactionProductionRepository;
    const applicationRepo = {
      record: vi.fn(),
      recordBatch: vi.fn().mockResolvedValue(undefined),
      getById: vi.fn(),
      listByTask: vi.fn(),
      listByStep: vi.fn(),
      listByProduction: vi.fn(),
      summarizeByTask: vi.fn(),
    } satisfies CompactionApplicationRepository;

    const warnLog = vi.fn();
    const svc = createCompactionAuditService({
      productionRepo,
      applicationRepo,
      flushBatchSize: 99,
      flushIntervalMs: 9999,
      logger: makeMockLogger(warnLog),
    });

    svc.recordProduction(sampleProduction());
    svc.recordApplication(sampleApplication());
    await svc.close();

    // production 失败被独立 log warn
    expect(warnLog).toHaveBeenCalledWith("audit.production_flush_failed", expect.any(Object));
    // application 成功(没 warn application 相关)
    expect(applicationRepo.recordBatch).toHaveBeenCalledOnce();
    expect(warnLog).not.toHaveBeenCalledWith("audit.application_flush_failed", expect.any(Object));
  });
});

describe("createNoopCompactionAuditService", () => {
  it("所有方法 no-op", async () => {
    const svc = createNoopCompactionAuditService();
    svc.recordProduction(sampleProduction());
    svc.recordApplication(sampleApplication());
    await svc.close();
    // 没抛,没断言失败
  });
});
