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

  it("file part（非 image）也应用 binary 剥离", () => {
    const filePart = { type: "file", mediaType: "application/pdf", data: "B".repeat(50_000) };
    const tokens = estimateTokens(filePart);
    expect(tokens).toBeLessThan(3000);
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
    // "hello" + "world" = 2 tokens in o200k_base; allow >= because chars/4 fallback
    // would give 3 instead. Either path stays < 20.
    expect(tokens).toBeGreaterThanOrEqual(2);
    expect(tokens).toBeLessThan(20);
  });
});
