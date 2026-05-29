/**
 * Compaction Audit Service —— batched + fire-and-forget facade。
 *
 * Hot-path contract:
 *   - `recordProduction` / `recordApplication` 签名 `void`,push 到 in-memory buffer 立即返回。
 *   - 不调 await,不抛错,不阻塞主流程。
 *
 * Flush 策略:
 *   - 满 `FLUSH_BATCH_SIZE`(默认 50)条 → 立即 flush
 *   - 否则 `FLUSH_INTERVAL_MS`(默认 200ms)后 flush
 *   - flush 失败仅 log warn,**不重试**(audit 是 best-effort,丢就丢)
 *
 * Graceful shutdown:
 *   - 进程退出前需要调 `close()`,把 buffer 内 pending events 一次性 flush 到 DB。
 *   - 否则 SIGTERM 时 < 200ms 内的 events 会丢。
 *   - server bootstrap (apps/server/src/index.ts) 注册 SIGTERM/SIGINT handler 调 close()。
 *
 * 为什么是 batched 而非每条立即写 DB:
 *   - 单 round 5-15 events × 100 round = 500-1500 DB writes per task,batch 后 → ~10-30 次
 *   - 减少 DB connection 占用 / 减少 PG roundtrip
 *   - 失败窗口 < 200ms,可接受(audit 不要求强一致)
 *
 * 详见 marketing doc § 压缩审计 → 写入语义。
 */

import { safePromise, type CompactionApplicationInput, type CompactionProductionInput } from "@zapvol/common";

import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { CompactionApplicationRepository } from "../repositories/compaction-application-repository";
import type { CompactionProductionRepository } from "../repositories/compaction-production-repository";

const FLUSH_INTERVAL_MS = 200;
const FLUSH_BATCH_SIZE = 50;
/** Per-table flush 超时(safePromise 内每个 Promise 独立超时,不影响主流程)*/
const FLUSH_TIMEOUT_MS = 5_000;

export interface CompactionAuditService {
  /**
   * Fire-and-forget production event recording. Pushes to in-memory buffer; flush 触发由
   * batch size / timer 决定。**Caller 不要 await** —— 返回值是 void(不是 Promise)。
   */
  recordProduction(input: CompactionProductionInput): void;

  /** Fire-and-forget application event recording. 同 recordProduction 语义。 */
  recordApplication(input: CompactionApplicationInput): void;

  /**
   * Graceful shutdown:flush buffer 后等待完成,然后清 timer。
   *
   * 必须在进程退出前调,否则 buffer 内 pending events(< 200ms 的)丢失。
   * 重复调用幂等(close 后再 record 仍会推到 buffer,但 timer 不再 schedule —— 这是设计有意,
   * shutdown 后的 audit calls 会变成"无人收件",log warn 但不影响主流程)。
   */
  close(): Promise<void>;
}

interface CompactionAuditServiceDeps {
  productionRepo: CompactionProductionRepository;
  applicationRepo: CompactionApplicationRepository;
  logger?: Logger;
  /** Override for testing — 默认 200ms */
  flushIntervalMs?: number;
  /** Override for testing — 默认 50 */
  flushBatchSize?: number;
}

export function createCompactionAuditService(deps: CompactionAuditServiceDeps): CompactionAuditService {
  const log = (deps.logger ?? noopLogger).child({ module: "compaction-audit" });
  const flushIntervalMs = deps.flushIntervalMs ?? FLUSH_INTERVAL_MS;
  const flushBatchSize = deps.flushBatchSize ?? FLUSH_BATCH_SIZE;

  // ── In-memory buffers + flush state ──────────────────────────
  const productionBuffer: CompactionProductionInput[] = [];
  const applicationBuffer: CompactionApplicationInput[] = [];
  let flushTimer: NodeJS.Timeout | null = null;
  let flushInFlight: Promise<void> | null = null;
  let closed = false;

  function scheduleFlush(): void {
    if (closed) return;
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, flushIntervalMs);
  }

  function maybeImmediateFlush(): void {
    if (closed) return;
    if (productionBuffer.length + applicationBuffer.length < flushBatchSize) return;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flush();
  }

  async function flush(): Promise<void> {
    // 单飞:同时多个 trigger 时只有一个执行,其他等当前完成
    if (flushInFlight) return flushInFlight;

    const prods = productionBuffer.splice(0);
    const apps = applicationBuffer.splice(0);
    if (prods.length === 0 && apps.length === 0) return;

    flushInFlight = (async () => {
      try {
        // 并发写两表,**独立 catch + 超时保护**(safePromise):
        //   - 一个表写挂不影响另一个(原 Promise.all 会让 first-rejection 短路)
        //   - 5s 超时防 PG 网络挂死把 audit flush 永久卡死
        //   - 总是 resolve,无需外层 try/catch
        const [prodResult, appResult] = await safePromise(
          [
            prods.length > 0 ? deps.productionRepo.recordBatch(prods) : Promise.resolve(),
            apps.length > 0 ? deps.applicationRepo.recordBatch(apps) : Promise.resolve(),
          ] as const,
          { timeout: FLUSH_TIMEOUT_MS },
        );

        if (!prodResult.ok && prods.length > 0) {
          log.warn("audit.production_flush_failed", { count: prods.length, err: prodResult.error });
        }
        if (!appResult.ok && apps.length > 0) {
          log.warn("audit.application_flush_failed", { count: apps.length, err: appResult.error });
        }
      } finally {
        flushInFlight = null;
      }
    })();

    return flushInFlight;
  }

  return {
    recordProduction(input) {
      if (closed) {
        log.warn("audit.record_after_close", { type: "production", productionType: input.productionType });
        return;
      }
      productionBuffer.push(input);
      maybeImmediateFlush();
      scheduleFlush();
    },

    recordApplication(input) {
      if (closed) {
        log.warn("audit.record_after_close", { type: "application", applicationType: input.applicationType });
        return;
      }
      applicationBuffer.push(input);
      maybeImmediateFlush();
      scheduleFlush();
    },

    async close() {
      if (closed) return;
      closed = true;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      // 等当前 flush 完(若有),然后 final flush 一次清空 buffer
      if (flushInFlight) await flushInFlight;
      await flush();
    },
  };
}

/**
 * No-op audit service —— 测试 / 不需要 audit 的场景使用。
 * 所有方法是同步 no-op,close 立即 resolve。
 */
export function createNoopCompactionAuditService(): CompactionAuditService {
  return {
    recordProduction() {
      // noop
    },
    recordApplication() {
      // noop
    },
    async close() {
      // noop
    },
  };
}
