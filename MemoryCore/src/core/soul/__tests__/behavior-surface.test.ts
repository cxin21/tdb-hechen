import { describe, expect, it } from "vitest";
import { BEHAVIOR_MAX_CHARS, BEHAVIOR_MAX_ROWS } from "../behavior-evidence.js";
import { renderSoulLiveBehavior } from "../soul-prompt.js";

function row(minute: number, quote = "我先跑了一遍复现，把日志抓全再改。") {
  // 不带 Z：按本地墙钟解析，断言里的 09:xx 在任何时区都成立。
  return { at: "2026-11-06T09:" + String(minute).padStart(2, "0") + ":00", kindLabel: "纠正", quote };
}

describe("soul-prompt：行为事实节的注入形态（W1 / ADR-0033）", () => {
  it("没有事实就什么都不写", () => {
    expect(renderSoulLiveBehavior({ rows: [] })).toBe("");
  });

  it("逐行给：时刻 + 场合 + 她自己的原话", () => {
    const text = renderSoulLiveBehavior({ rows: [row(20)] });
    expect(text).toContain("## 【你最近是怎么做的】");
    expect(text).toContain("- 11-06 09:20（纠正）你：我先跑了一遍复现，把日志抓全再改");
  });

  it("A1 守卫：不出现六轴数值、轴名与综合结论", () => {
    const text = renderSoulLiveBehavior({ rows: [row(20), row(21, "我先把分支切出来再改。"), row(22, "我说：这条我不改了。")] });
    expect(text).not.toContain("综合分析性格");
    expect(text).not.toMatch(/warmth|agency|rigor|openness|stability|boundary/u);
    expect(text).not.toMatch(/\d\.\d{2}/u);
  });

  it("A3 守卫：行数与字数双上限，超了丢尾行不切半句", () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(i, "第" + i + "次" + "复现".repeat(30) + "。")).filter(
      (r) => r.quote.length > 0,
    );
    const text = renderSoulLiveBehavior({ rows });
    const lines = text.split("\n").filter((l) => l.startsWith("- "));
    expect(lines.length).toBeLessThanOrEqual(BEHAVIOR_MAX_ROWS);
    expect(text.length).toBeLessThanOrEqual(BEHAVIOR_MAX_CHARS + 40);
    for (const line of lines) expect(line.endsWith("。")).toBe(false);
  });
});
