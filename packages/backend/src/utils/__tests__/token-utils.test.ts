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
