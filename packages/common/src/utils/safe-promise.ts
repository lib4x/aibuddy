export type SafeResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

export interface SafePromiseOptions {
  /** 单个 Promise 的超时毫秒，默认 5000 */
  timeout?: number;
  /** 超时时抛出还是返回 error，默认 false（返回 error）*/
  throwOnTimeout?: boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number, label?: string): Promise<T> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Timeout after ${ms}ms${label ? ` [${label}]` : ""}`)), ms),
  );
  return Promise.race([p, timer]);
}

/**
 * Promise.all 的安全版：
 * - 每项独立 catch，不因单个失败/挂起而阻塞整体
 * - 每项带超时保护
 * - 总是 resolve，结果数组与入参等长
 */
export async function safePromise<T extends readonly unknown[]>(
  promises: readonly [...{ [K in keyof T]: Promise<T[K]> }],
  options: SafePromiseOptions = {},
): Promise<{ [K in keyof T]: SafeResult<T[K]> }> {
  const { timeout = 5_000 } = options;

  const wrapped = promises.map((p, i) =>
    withTimeout(p as Promise<unknown>, timeout, `index:${i}`)
      .then((value): SafeResult<unknown> => ({ ok: true, value }))
      .catch((error): SafeResult<unknown> => ({ ok: false, error })),
  );

  return Promise.all(wrapped) as Promise<any>;
}

/** 从 SafeResult 中解包，失败时抛出 */
export function unwrap<T>(r: SafeResult<T>, label = "safePromise"): T {
  if (r.ok) return r.value;
  throw r.error ?? new Error(`${label}: unknown error`);
}

// ============================================================================
// fireAndForget —— 单 Promise 的"丢弃后忘掉"helper
// ============================================================================

export interface FireAndForgetOptions {
  /**
   * 失败时的回调。未提供则默认 `console.warn`(带 label 前缀)。
   *
   * Caller 通常注入自己的 logger:
   * ```ts
   * fireAndForget(p, { label: "audit.record", onError: (err) => log.warn("audit.record_failed", { err }) });
   * ```
   */
  onError?: (error: unknown) => void;
  /**
   * 超时毫秒。超时后 Promise 算失败,触发 onError(error = `Timeout after Nms`)。
   * 不传(undefined)= 无超时,Promise 永远等。
   *
   * 推荐对外部 IO(DB/网络/沙箱)设超时,纯内存计算可省略。
   */
  timeout?: number;
  /** label 用于 console.warn 默认输出辨识。`onError` 注入时不影响日志格式。 */
  label?: string;
}

/**
 * 启动 Promise 后立即返回(不 await),失败由 `onError` / 默认 console.warn 兜底吞掉。
 *
 * **何时用**:
 *   - 后台异步操作不需要等结果(audit / 日志 / cache warm / fire metric)
 *   - hot path 上不能阻塞 caller,但仍要确保 unhandled rejection 不污染主流程
 *
 * **何时不用**:
 *   - 多个并发 Promise 需要逐项独立结果 → 用 `safePromise([...])` 拿 SafeResult[]
 *   - caller 要 await 结果 → 直接 `await p` 不需要 helper
 *   - Promise 失败是业务错误必须 propagate → 不要吞,正常 await + throw
 *
 * **示例**:
 * ```ts
 * fireAndForget(repo.recordAudit({ event }), {
 *   label: "audit.record",
 *   timeout: 5000,
 *   onError: (err) => log.warn("audit.record_failed", { event, err }),
 * });
 * // caller 继续往下跑,不等 recordAudit
 * ```
 */
export function fireAndForget(promise: Promise<unknown>, options: FireAndForgetOptions = {}): void {
  const wrapped =
    options.timeout != null && options.timeout > 0 ? withTimeout(promise, options.timeout, options.label) : promise;

  wrapped.catch((error) => {
    if (options.onError) {
      try {
        options.onError(error);
      } catch {
        // onError 本身抛错也不能传播 —— fireAndForget 的契约是绝不打扰 caller
        // (有 logger crash 等极端 case 也兜住)
      }
      return;
    }
    // 默认 console.warn 兜底,带 label 辨识
    // eslint-disable-next-line no-console
    console.warn(`fireAndForget${options.label ? ` [${options.label}]` : ""} unhandled rejection:`, error);
  });
}
