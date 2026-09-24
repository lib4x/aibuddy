/**
 * Conversion post-processing: page-anchored assembly and heading inference for
 * flat OCR output. The inference must promote real section titles while leaving
 * value lines, sentences, tables and existing headings alone.
 */

import { describe, expect, it } from "vitest";

import { assemblePagedMarkdown, inferNumberedHeadings } from "../document-converter";
import { parseOutline } from "../knowledge-outline";

describe("assemblePagedMarkdown", () => {
  it("orders pages and prefixes each with its anchor", () => {
    const md = assemblePagedMarkdown([
      { page: 2, markdown: "second", confidence: null },
      { page: 1, markdown: "first\r\n", confidence: null },
    ]);
    expect(md).toBe("<!-- page:1 -->\nfirst\n\n<!-- page:2 -->\nsecond");
  });
});

describe("inferNumberedHeadings", () => {
  it("promotes numbered section titles by depth", () => {
    const md = inferNumberedHeadings("1 目的与范围\n本规范适用于 SMT 产线。\n3.2 炉温测试\n3.2.1 测温板要求");
    expect(md.split("\n")).toEqual([
      "## 1 目的与范围",
      "本规范适用于 SMT 产线。",
      "### 3.2 炉温测试",
      "#### 3.2.1 测温板要求",
    ]);
    expect(parseOutline(md).map((s) => s.anchor)).toEqual(["1", "3.2", "3.2.1"]);
  });

  it("promotes Chinese chapter / section markers", () => {
    expect(inferNumberedHeadings("第三章 质量要求\n第2节 焊点验收")).toBe("## 第三章 质量要求\n### 第2节 焊点验收");
  });

  it("leaves values, sentences, tables, HTML and headings untouched", () => {
    const input = [
      "25 N·m",
      "235 ℃",
      "1 每班开线前使用测温板测试一次，并记录。",
      "| 1 规格 | 扭矩 |",
      "<table><tr><td>1 M8</td></tr></table>",
      "## 4 已是标题",
      "<!-- page:3 -->",
    ].join("\n");
    expect(inferNumberedHeadings(input)).toBe(input);
  });

  it("does not touch fenced code", () => {
    const input = "```\n1 step one\n```";
    expect(inferNumberedHeadings(input)).toBe(input);
  });
});
