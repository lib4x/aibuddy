/**
 * LLM 调用前的防御性 sanitizer。
 *
 * 目标：`JSON.stringify(sanitizeForLLM(x))` 永远不得抛错。防三类失败模式：
 *
 * 1. 循环引用 —— 直接或间接。替换为 marker `{ "__sanitized": "circular" }`。
 * 2. `BigInt` 值 —— `JSON.stringify` 原生对其抛错。强制转为字符串。
 * 3. 超大 payload —— 单个工具输出含 5 MB 字符串会撑爆 LLM context。截断到
 *    `MAX_STRING_LEN` 并追加 `…[truncated N chars]`，让模型能察觉被截断。
 *
 * sanitizer 是**纯函数** —— 不碰 deps / IO / logger。sanitize 失败视为代码 bug。
 */

const MAX_STRING_LEN = 50_000;
const MAX_ARRAY_LEN = 1_000;

export function sanitizeForLLM<T>(value: T): T {
  const seen = new WeakSet<object>();
  return walk(value, seen) as T;
}

function walk(value: unknown, seen: WeakSet<object>): unknown {
  // -- 原始类型 & 特殊处理的非对象 --
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return truncateString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "function" || typeof value === "symbol") return undefined;

  // -- Date → ISO 字符串（等同 JSON.stringify 默认行为，此处显式处理）--
  if (value instanceof Date) return value.toISOString();

  // -- 其余必为对象 —— 检查循环引用 --
  if (typeof value !== "object") return value;
  if (seen.has(value)) return { __sanitized: "circular" };
  seen.add(value);

  // -- 数组 --
  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY_LEN).map((v) => walk(v, seen));
    if (value.length > MAX_ARRAY_LEN) {
      out.push({ __sanitized: "truncated_array", droppedCount: value.length - MAX_ARRAY_LEN });
    }
    return out;
  }

  // -- Buffer / TypedArray / Map / Set → 用 marker 表示（LLM 不需要字节）--
  if (value instanceof Map) {
    return { __sanitized: "map", size: value.size };
  }
  if (value instanceof Set) {
    return { __sanitized: "set", size: value.size };
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return { __sanitized: "binary", byteLength: getByteLength(value) };
  }

  // -- 普通对象 --
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const inner = (value as Record<string, unknown>)[key];
    const sanitized = walk(inner, seen);
    if (sanitized !== undefined) out[key] = sanitized;
  }
  return out;
}

function truncateString(s: string): string {
  if (s.length <= MAX_STRING_LEN) return s;
  return `${s.slice(0, MAX_STRING_LEN)}…[truncated ${s.length - MAX_STRING_LEN} chars]`;
}

function getByteLength(v: ArrayBufferView | ArrayBuffer): number {
  if (v instanceof ArrayBuffer) return v.byteLength;
  return v.byteLength;
}
