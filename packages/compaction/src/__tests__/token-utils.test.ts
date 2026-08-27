import { describe, expect, it } from "vitest";

import { estimateTokens } from "../token-utils";

describe("estimateTokens — 基础", () => {
  it("string → tokenize 文本", () => {
    expect(estimateTokens("hello world")).toBeGreaterThan(0);
  });

  it("object → JSON stringify 后 tokenize", () => {
    const obj = { foo: "bar", num: 42 };
    expect(estimateTokens(obj)).toBeGreaterThan(0);
  });

  it("空字符串 → 0 tokens", () => {
    expect(estimateTokens("")).toBe(0);
  });
});

describe("estimateTokens — CJK 感知 char 启发式", () => {
  it("ASCII 文本 ≈ chars/4 ceiling", () => {
    const s = "a".repeat(4000);
    // 纯 ASCII,非 JSON → 全走 LATIN_CHARS_PER_TOKEN=4
    expect(estimateTokens(s)).toBe(Math.ceil(s.length / 4));
  });

  it("短串靠 ceiling 不被算成 0", () => {
    expect(estimateTokens("ab")).toBe(1); // ceil(2/4)=1,不是 0
  });

  it("CJK 比同长度 ASCII 稠密得多(纯 chars/4 会严重低估)", () => {
    const cjk = "上下文压缩与缓存".repeat(50); // 400 个汉字
    const ascii = "a".repeat(400);
    // CJK /1.5 ≈ 267 token,ASCII /4 = 100 token → CJK 必须明显更多
    expect(estimateTokens(cjk)).toBeGreaterThan(estimateTokens(ascii) * 2);
  });

  it("JSON 文本比同长度散文稠密(/2 vs /4)", () => {
    const json = JSON.stringify({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 });
    const prose = "x".repeat(json.length); // 同长度纯文本
    // looksLikeJson 命中 → /2;散文 → /4 → JSON 约 2×
    expect(estimateTokens(json)).toBeGreaterThan(estimateTokens(prose) * 1.5);
  });

  it("嵌套结构里 CJK 同样稠密(递归走叶子)", () => {
    const cjk = estimateTokens([{ role: "user", content: "上下文压缩".repeat(200) }]);
    const ascii = estimateTokens([{ role: "user", content: "a".repeat(1000) }]);
    expect(cjk).toBeGreaterThan(ascii);
  });
});

// PR 9 Bug A 修复：image / file part 不应按 base64 长度 tokenize
describe("estimateTokens — 多模态预处理（PR 9 Bug A 修复）", () => {
  it("image part 含大型 base64 → 不按字节 tokenize（替换 placeholder + 固定 ~2000 开销）", () => {
    const largeBase64 = "A".repeat(50_000); // 50K chars base64
    const imagePart = { type: "image", mediaType: "image/png", image: largeBase64 };

    const tokens = estimateTokens(imagePart);

    // 若按 base64 tokenize：50K chars ≈ 12K+ tokens
    // 修复后：placeholder 几个 token + IMAGE_TOKEN_ESTIMATE=2000 固定开销 → ~2000-2100
    expect(tokens).toBeLessThan(3000); // 远小于 50K base64 的实际 tokenize 结果
    expect(tokens).toBeGreaterThan(1900); // 至少有固定开销
  });

  it("image part 不论 base64 大小，token 数大致稳定（~2000 + metadata）", () => {
    const small = { type: "image", mediaType: "image/png", image: "A".repeat(1000) };
    const large = { type: "image", mediaType: "image/png", image: "A".repeat(100_000) };

    const tokensSmall = estimateTokens(small);
    const tokensLarge = estimateTokens(large);

    // 大小差距 100×，但 token 估算应接近（替换为相同 placeholder 后）
    expect(Math.abs(tokensLarge - tokensSmall)).toBeLessThan(50);
  });

  it("非图片文件使用保守估算，不与图片固定值混算", () => {
    const filePart = { type: "file", mediaType: "application/pdf", data: "B".repeat(50_000) };
    const tokens = estimateTokens(filePart);
    expect(tokens).toBeGreaterThan(12_000);
  });

  it("纯文本 part 不受影响", () => {
    const textPart = { type: "text", text: "hello world" };
    const tokens = estimateTokens(textPart);
    // 几个字段 + "hello world" → 应该是十几个 token，不会被加 2000
    expect(tokens).toBeLessThan(50);
  });

  it("混合 message：text + image 应正确计算（image 加 ~2000，text 正常 tokenize）", () => {
    const msg = {
      role: "user",
      content: [
        { type: "text", text: "describe this" },
        { type: "image", mediaType: "image/png", image: "A".repeat(50_000) },
      ],
    };
    const tokens = estimateTokens(msg);
    // text 部分几十 token + image ~2000 → 总 ~2050
    expect(tokens).toBeGreaterThan(2000);
    expect(tokens).toBeLessThan(2200);
  });

  it("数组中含多个 image part → 累加固定开销", () => {
    const msg = {
      content: [
        { type: "image", mediaType: "image/png", image: "X".repeat(10_000) },
        { type: "image", mediaType: "image/jpeg", image: "Y".repeat(10_000) },
      ],
    };
    const tokens = estimateTokens(msg);
    // 2 个 image × ~2000 = ~4000 + metadata
    expect(tokens).toBeGreaterThan(3900);
    expect(tokens).toBeLessThan(4500);
  });

  it("非 image / file 但带 mediaType=image/* → 仍识别为 image", () => {
    // AI SDK 多种 part 形态可能用 mediaType 而非 type
    const part = { id: "x", mediaType: "image/jpeg", url: "data:image/jpeg;base64,..." + "Z".repeat(50_000) };
    const tokens = estimateTokens(part);
    expect(tokens).toBeLessThan(3000);
  });
});

// Per-block 分发(Path A token 估算修复 §12.9)
describe("estimateTokens — per-block 分发", () => {
  it("ModelMessage tool-call: 只算 toolName + JSON.stringify(input)", () => {
    const part = {
      type: "tool-call",
      toolCallId: "call_abc",
      toolName: "read_file",
      input: { path: "/etc/hosts", offset: 0, limit: 500 },
    };
    const tokens = estimateTokens(part);
    // toolCallId 不计;只算 toolName + JSON.stringify(input)
    // 大致 "read_file" (~2) + '{"path":"/etc/hosts","offset":0,"limit":500}' (~15-20)
    expect(tokens).toBeGreaterThan(10);
    expect(tokens).toBeLessThan(80);
  });

  it("ModelMessage tool-result text output: 只算 value 字符串", () => {
    const part = {
      type: "tool-result",
      toolCallId: "call_abc",
      toolName: "read_file",
      output: { type: "text", value: "hello world from file" },
    };
    const tokens = estimateTokens(part);
    // 只算 "hello world from file" 字符串本身(~5 token)+ TOOL_RESULT_FRAMING_TOKENS(25)
    // 不算 type / toolCallId / toolName。toolCallId 长度若被错误计入会增加 ~3 token。
    expect(tokens).toBeGreaterThan(2);
    expect(tokens).toBeLessThan(40);
  });

  it("ModelMessage tool-result json output: stringify value", () => {
    const part = {
      type: "tool-result",
      toolCallId: "call_abc",
      toolName: "list_files",
      output: { type: "json", value: { files: ["a.ts", "b.ts", "c.ts"] } },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThan(5);
    expect(tokens).toBeLessThan(60);
  });

  it("ModelMessage tool-result content[] mixed text + image", () => {
    const part = {
      type: "tool-result",
      toolCallId: "call_abc",
      toolName: "screenshot",
      output: {
        type: "content",
        value: [
          { type: "text", text: "screenshot taken" },
          { type: "image-data", data: "A".repeat(50_000), mediaType: "image/png" },
        ],
      },
    };
    const tokens = estimateTokens(part);
    // text 几个 token + image 2000
    expect(tokens).toBeGreaterThan(2000);
    expect(tokens).toBeLessThan(2050);
  });

  it("reasoning part: 只 tokenize text", () => {
    const part = { type: "reasoning", text: "thinking about the problem step by step" };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThan(3);
    expect(tokens).toBeLessThan(30);
  });

  it("UIMessage tool-* part: 算 toolName + input + output", () => {
    const part = {
      type: "tool-read_file",
      toolCallId: "call_abc",
      toolName: "read_file",
      state: "output-available",
      input: { path: "/etc/hosts" },
      output: { text: "file contents here" },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThan(5);
    expect(tokens).toBeLessThan(100);
  });

  it("静态 UI tool part 从 type 提取工具名", () => {
    const shortName = estimateTokens({ type: "tool-x", state: "input-available", input: {} });
    const longName = estimateTokens({
      type: "tool-a_very_long_descriptive_tool_name",
      state: "input-available",
      input: {},
    });
    expect(longName).toBeGreaterThan(shortName);
  });

  it("未完成的 UI tool part 不计 tool-result framing", () => {
    const pending = estimateTokens({ type: "tool-read_file", state: "input-available", input: {} });
    const complete = estimateTokens({
      type: "tool-read_file",
      state: "output-available",
      input: {},
      output: "",
    });
    expect(complete - pending).toBe(25);
  });

  it("step-start / step-end: 0 tokens(meta-only)", () => {
    expect(estimateTokens({ type: "step-start" })).toBe(0);
    expect(estimateTokens({ type: "step-end" })).toBe(0);
  });

  it("ModelMessage assistant with tool-call array: per-block 汇总", () => {
    const msg = {
      role: "assistant",
      content: [
        { type: "text", text: "Let me check that file." },
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "read_file",
          input: { path: "/etc/hosts" },
        },
      ],
    };
    const tokens = estimateTokens(msg);
    expect(tokens).toBeGreaterThan(5);
    expect(tokens).toBeLessThan(100);
  });

  it("Per-block 比整体 stringify 更准确(tool-call 场景)", () => {
    // 旧实现会把整个 part 包括 toolCallId / type 都 stringify 进去
    // 新实现只算 toolName + JSON.stringify(input),减少结构开销
    const part = {
      type: "tool-call",
      toolCallId: "call_with_a_long_uuid_string_that_should_not_be_counted_xxxxxxxxxxxxxxx",
      toolName: "x",
      input: { a: 1 },
    };
    const tokens = estimateTokens(part);
    // toolCallId 长度 73 但不计;只 "x" + '{"a":1}' = ~5 tokens + TOOL_USE_FRAMING_TOKENS(30) = ~35。
    // 若 toolCallId 被错误计入会变 ~53(73 字符约 18 token),所以 <45 仍能验证 stripped。
    expect(tokens).toBeLessThan(45);
  });

  it("tool-result 内 ToolUIPart-shaped output(无 discriminated type): stringify 兜底", () => {
    // AI SDK 在某些场景 output 没有 discriminator(直接是 plain object)
    const part = {
      type: "tool-result",
      toolCallId: "call_abc",
      toolName: "x",
      output: { foo: "bar", count: 42 },
    };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThan(2);
    expect(tokens).toBeLessThan(40);
  });

  it("自定义 type 未知 part: stripBinary + stringify 兜底", () => {
    const part = { type: "custom-future-type", payload: "hello world" };
    const tokens = estimateTokens(part);
    expect(tokens).toBeGreaterThan(3);
    expect(tokens).toBeLessThan(40);
  });

  it("数组形态: 递归相加,过滤 null/undefined", () => {
    const messages = [{ role: "user", content: "hello" }, null, undefined, { role: "assistant", content: "world" }];
    const tokens = estimateTokens(messages);
    // 两条 message-shaped:各 MESSAGE_FRAMING(4) + ceil(5/4)=2 → 共 ~12,稳在 [2,20)。
    expect(tokens).toBeGreaterThanOrEqual(2);
    expect(tokens).toBeLessThan(20);
  });
});

describe("estimateTokens — 健壮性", () => {
  it("循环引用和 BigInt 不会中断估算", () => {
    const value: Record<string, unknown> = { count: 1n };
    value.self = value;
    expect(() => estimateTokens(value)).not.toThrow();
    expect(estimateTokens(value)).toBeGreaterThan(0);
  });

  it("emoji 和补充平面 CJK 不按 UTF-16 拉丁字符估算", () => {
    const emoji = "😀".repeat(100);
    const latin = "a".repeat(100);
    const extensionB = "𠀀".repeat(100);
    expect(estimateTokens(emoji)).toBeGreaterThan(estimateTokens(latin));
    expect(estimateTokens(extensionB)).toBeGreaterThan(estimateTokens(latin));
  });
});
