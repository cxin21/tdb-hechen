/**
 * ADR-0034：判重比较文本落在原子断言上。
 *
 * 事实行的 content 是情境叙事（一个情境一条），而判重单位是原子断言；
 * 拿叙事去比会把同一情境里的另一条断言判成已存在（skip 不落库，索引丢一条）。
 * 这里只钉三件事：有短语用短语、短语空白回落、没有该键逐位回落 content。
 */
import { describe, expect, it } from "vitest";
import { comparisonContentOf } from "./l1-dedup.js";

const NARRATIVE = "用户在排查召回超时时先读了 auto-recall 的超时分支，把 timeoutMs 从 5000 调到 8000，随后复跑离线集确认没退化。";

describe("comparisonContentOf（ADR-0034）", () => {
  it("事实行：比较文本用 metadata.fact_phrase，不用叙事", () => {
    const out = comparisonContentOf(NARRATIVE, { fact_phrase: "召回超时 timeoutMs = 8000" });
    expect(out).toBe("召回超时 timeoutMs = 8000");
    expect(out).not.toContain("排查");
  });

  it("短语是空白串：回落 content（不产生空比较文本）", () => {
    expect(comparisonContentOf(NARRATIVE, { fact_phrase: "   " })).toBe(NARRATIVE);
    expect(comparisonContentOf(NARRATIVE, { fact_phrase: 42 })).toBe(NARRATIVE);
  });

  it("普通记忆行（无该键）：逐位回落 content", () => {
    expect(comparisonContentOf(NARRATIVE, {})).toBe(NARRATIVE);
    expect(comparisonContentOf(NARRATIVE, undefined)).toBe(NARRATIVE);
  });
});