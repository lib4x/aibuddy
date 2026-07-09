export type SafeResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

export interface SettleAllOptions {
  /** 单个 Promise 的超时毫秒，默认 5000 */
  timeout?: number;
  /** 超时时抛出还是返回 error，默认 false（返回 error）*/
  throwOnTimeout?: boolean;
}

/**
 * 给一个 promise 套上自决的固定 ms 预算:到时间未完成就 reject。
 *
 * 单一职责:**只**响应自己的时钟,不响应外部信号。要响应外部 AbortSignal 用 `withAbort`;
 * 两者都要用 `withDeadline`(combo sugar)。
 *
 * 何时用:
 *   - 给一个不支持 signal 的单次 op 设纯粹的固定 ms 上限,跟外部取消无关
 *     (单次 DB/网络/沙箱调用兜底、健康检查、retry backoff 的硬上限)
 *
 * 何时不用:
 *   - 要响应用户 Stop / parent agent 取消 → `withAbort`;两者都要 → `withDeadline`
 *   - 多路并发、每项各自超时 → `settleAll`(每项已自带 timeout,别在外面再套一层)
 *
 * 实现要点:不论 promise 先完成还是 timer 先触发,timer 都会被 clearTimeout —— 避免
 * 高并发下大量未到期 setTimeout 挂在 event loop 上累积内存。
 */
export function withTimeout<T>(p: Promise<T>, ms: number, label?: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timerId = setTimeout(() => reject(new Error(`Timeout after ${ms}ms${label ? ` [${label}]` : ""}`)), ms);
    p.then(
      (v) => {
        clearTimeout(timerId);
        resolve(v);
      },
      (e) => {
        clearTimeout(timerId);
        reject(e);
      },
    );
  });
}

/**
 * 让一个不接受 AbortSignal 的 Promise 在 signal abort 时立刻 reject AbortError。
 *
 * 与 `withTimeout` 的关系:都是"提前 reject"的接缝,但触发源不同 ——
 *   - `withTimeout`:caller 自决的固定 ms
 *   - `withAbort`:外部派发的 AbortSignal(streamText 的 stepMs / 用户 Stop / parent agent 取消)
 *
 * 两者都想要:`withDeadline({ ms, signal })`(combo sugar)。
 *
 * 注意:reject 后底层 HTTP/SDK 调用并不会真停,只是 caller 立刻解锁,栈往上推进。
 * GC 会在 onAbort 解除监听 + Promise 落地后随后清掉。完整的 abort propagation 需要
 * 下游 SDK 自己也支持 signal —— 这里只是"上游有 signal,下游 API 没 signal"的接缝。
 *
 * 何时用:
 *   - tool.execute 拿到 AI SDK 的 abortSignal,但内部调了不支持 signal 的 SDK(Exa / Tavily / 老 HTTP client)
 *   - service / hook 收到 request abort signal,想给某个不支持 signal 的内部 op 加响应
 *
 * 何时不用:
 *   - 你只想设固定 timeout,跟外部信号无关 → 用 `withTimeout` / `settleAll`
 *   - 下游 SDK 原生支持 `{ signal }` → 直接传,别套壳(套了会有两个监听点,徒增开销)
 *
 * 与 `fireAndForget` 不同:`withAbort` reject 会向上传播,**不 swallow**;tool 上游 catch
 * 才能生成 tool-error 喂给模型。要静默兜底用 fireAndForget,要响应取消用 withAbort。
 */
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

export interface WithDeadlineOptions {
  /** 自决的预算 ms。不传 = 无 self-timeout,只看 signal。 */
  ms?: number;
  /** 上游 AbortSignal。不传 = 不响应外部取消。 */
  signal?: AbortSignal;
  /** 用于 `withTimeout` 抛错时的 label:`Timeout after Nms [label]`。 */
  label?: string;
}

/**
 * 组合 `withTimeout` + `withAbort` —— 给 promise 同时挂"自己的预算"和"上游 signal"。
 *
 * 单 promise(tool.execute 调外部 SDK / sandbox):
 * ```ts
 * await withDeadline(getExa().search(q), { ms: 30_000, signal: abortSignal, label: "exa.people" });
 * ```
 *
 * promise 数组:等价 `Promise.all` + 一个**共享** deadline —— 全需 / fail-fast,返回 tuple:
 * ```ts
 * const [a, b] = await withDeadline([loadA(), loadB()], { ms: 30_000, signal });
 * ```
 * 注意与 `settleAll` 的区别:`settleAll` 是**每项各自超时 + 降级**(返回 `SafeResult[]`);
 * 这里是**一个共享时钟 + 任一失败即整体抛**(返回值 tuple)。要 partial success 用 `settleAll`。
 *
 * 任一触发:ms 到 → `Error("Timeout after Nms [label]")`;signal abort → `DOMException("Aborted","AbortError")`。
 * 两者都不传:返回原 promise(数组则 `Promise.all` 后)无额外副作用。实现是薄链式包装,继承底层原子的清理保证。
 */
export function withDeadline<T>(promise: Promise<T>, options: WithDeadlineOptions): Promise<T>;
export function withDeadline<T extends readonly unknown[]>(
  promises: readonly [...{ [K in keyof T]: Promise<T[K]> }],
  options: WithDeadlineOptions,
): Promise<T>;
export function withDeadline(
  input: Promise<unknown> | readonly Promise<unknown>[],
  options: WithDeadlineOptions,
): Promise<unknown> {
  let p = Array.isArray(input) ? Promise.all(input) : (input as Promise<unknown>);
  if (options.ms != null && options.ms > 0) p = withTimeout(p, options.ms, options.label);
  if (options.signal) p = withAbort(p, options.signal);
  return p;
}

/**
 * `Promise.allSettled` 的加料版 —— 同一语义(全部跑到终态、逐项给结局、整体不 reject),
 * 但补了三样原生没有的:
 * - **per-item timeout**:原生 allSettled 对永久挂起的 promise 无限等(挂起不算 settle);
 *   这里超时后把该项判为 `{ ok: false }`,其余照常返回
 * - **SafeResult**:`{ ok, value/error }` 带判别式,配 `unwrap()`,比原生 `PromiseSettledResult`
 *   的 `{ status, value/reason }` 用起来顺
 * - **tuple 类型**:入参是 tuple 时返回类型逐位对齐
 *
 * 用在 best-effort fan-out:多路并发、每路可独立降级、partial success 有意义(如多源检索聚合)。
 * all-or-nothing 的硬前置不要用它 —— 那种该 fail-fast,用 `Promise.all` + `withDeadline`。
 */
export async function settleAll<T extends readonly unknown[]>(
  promises: readonly [...{ [K in keyof T]: Promise<T[K]> }],
  options: SettleAllOptions = {},
): Promise<{ [K in keyof T]: SafeResult<T[K]> }> {
  const { timeout = 5_000 } = options;

  const wrapped = promises.map((p, i) =>
    withTimeout(p as Promise<unknown>, timeout, `index:${i}`)
      .then((value): SafeResult<unknown> => ({ ok: true, value }))
      .catch((error): SafeResult<unknown> => ({ ok: false, error })),
  );

  const settled = await Promise.all(wrapped);
  return settled as { [K in keyof T]: SafeResult<T[K]> };
}

/**
 * 从 SafeResult 中解包，失败时抛出。
 *
 * 典型配 `settleAll` —— 对**必须成功**的项 unwrap(失败即抛、fail-fast);
 * 可降级的项保留 SafeResult,自行判 `.ok` 走 fallback:
 * ```ts
 * const [primary, optional] = await settleAll([loadCritical(), loadNiceToHave()]);
 * const data = unwrap(primary, "loadCritical");      // 失败就抛
 * const extra = optional.ok ? optional.value : [];   // 可降级,不抛
 * ```
 */
export function unwrap<T>(r: SafeResult<T>, label = "settleAll"): T {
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
 *   - 多个并发 Promise 需要逐项独立结果 → 用 `settleAll([...])` 拿 SafeResult[]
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
