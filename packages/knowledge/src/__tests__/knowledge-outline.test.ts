/**
 * Ranked keyword search over sections. The load-bearing case is CJK bridging:
 * a query like "餐补" must still reach a "餐饮补助" section (no contiguous
 * substring) via shared single characters, while a title match keeps the
 * specific child section ranked above its enclosing parent. Also covers the
 * quoted exact-substring mode and ASCII multi-term coverage.
 */

import { describe, expect, it } from "vitest";

import { parseOutline, searchSections, tokenizeQuery } from "../knowledge-outline";

const DOC = `# 员工手册

## 1 差旅
出差相关规定见下。

### 1.1 餐饮补助
出差期间每日餐饮补助标准为 100 元。

### 1.2 交通补助
交通费用按实报销。

## 2 报销 meal allowance policy
Submit your meal allowance claim within 30 days. Employee id like EMP-2024 is required.
`;

const outline = parseOutline(DOC);
const search = (q: string) => searchSections(DOC, outline, q, 8);

describe("tokenizeQuery", () => {
  it("expands a CJK run into single chars + bigrams and keeps ascii words", () => {
    const terms = tokenizeQuery("餐补 meal");
    expect(terms).toContain("餐");
    expect(terms).toContain("补");
    expect(terms).toContain("餐补"); // bigram
    expect(terms).toContain("meal");
  });

  it("drops sub-2-char ascii noise but keeps CJK singles", () => {
    const terms = tokenizeQuery("a 补");
    expect(terms).not.toContain("a");
    expect(terms).toContain("补");
  });
});

describe("searchSections — CJK bridging + ranking", () => {
  it("finds 餐饮补助 for the non-contiguous query 餐补, ranked first", () => {
    const hits = search("餐补");
    expect(hits[0].title).toBe("1.1 餐饮补助");
  });

  it("ranks the term-covering section above a single-term one", () => {
    const hits = search("餐补");
    const meal = hits.find((h) => h.title === "1.1 餐饮补助")!; // 餐 + 补
    const transit = hits.find((h) => h.title === "1.2 交通补助"); // 补 only
    expect(transit).toBeDefined();
    expect(meal.score).toBeGreaterThan(transit!.score);
  });

  it("carries a representative snippet from the section body", () => {
    const hits = search("餐补");
    expect(hits[0].snippet).toContain("餐饮补助");
  });
});

describe("searchSections — ascii + exact phrase", () => {
  it("covers multiple ascii terms", () => {
    const hits = search("meal allowance");
    expect(hits[0].anchor).toBe("2");
  });

  it('"quoted" query matches an exact substring only', () => {
    const hits = search('"EMP-2024"');
    expect(hits).toHaveLength(1);
    expect(hits[0].anchor).toBe("2");
  });

  it("returns nothing when no term matches", () => {
    expect(search("zzzznomatch")).toHaveLength(0);
  });
});
