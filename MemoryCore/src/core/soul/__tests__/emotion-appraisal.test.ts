import { describe, expect, it } from "vitest";
import {
  EMOTION_SECTION_MAX_CHARS,
  emotionStamp,
  parseEmotionAppraisal,
  renderEmotionSection,
  type EmotionReading,
} from "../emotion-appraisal.js";

const MSG = "这个改动又没跑测试就推了，我这边线上直接挂了。";
const PRIOR: EmotionReading = { label: "有点沉", valence: -0.4, arousal: 0.4 };

function body(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    before: { label: "有点沉", valence: -0.42, arousal: 0.4 },
    after: { label: "被戳到了", valence: -0.6, arousal: 0.55 },
    trigger: { quote: "又没跑测试就推了", referent: "这次改动" },
    ...over,
  });
}

function ok(raw: string, prior: EmotionReading | null = PRIOR) {
  return parseEmotionAppraisal(raw, { message: MSG, prior });
}

describe("G1 结构", () => {
  it("非 JSON 整条拒", () => {
    const r = ok("她有点难受");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G1");
  });
  it("未知键整条拒（模型多给解释也算不合格）", () => {
    const r = ok(JSON.stringify({ ...JSON.parse(body()), reason: "因为他没测试" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("unknown-key:reason");
  });
  it("缺 after 整条拒", () => {
    const r = ok(JSON.stringify({ trigger: { quote: "又没跑测试就推了", referent: "这次改动" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G1");
  });
});

describe("G2 域", () => {
  it("NaN 整条拒", () => {
    const r = ok(body({ after: { label: "被戳到了", valence: Number.NaN, arousal: 0.5 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G2");
  });
  it("缺 arousal 整条拒（不补 0）", () => {
    const r = ok(body({ after: { label: "被戳到了", valence: -0.6 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G2");
  });
  it("越界只钳不拒：方向保留", () => {
    const r = ok(body({ after: { label: "被戳到了", valence: -1.7, arousal: 1.4 } }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.after.valence).toBe(-1);
      expect(r.value.after.arousal).toBe(1);
    }
  });
});

describe("G3 触发点逐字", () => {
  it("指不出本轮原话 → 整条拒", () => {
    const r = ok(body({ trigger: { quote: "你总是这样", referent: "这次改动" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("quote-not-in-message");
  });
  it("空白差异不影响逐字判定", () => {
    const r = ok(body({ trigger: { quote: "又没跑测试  就推了", referent: "这次改动" } }));
    expect(r.ok).toBe(true);
  });
  it("空 quote 整条拒", () => {
    const r = ok(body({ trigger: { quote: "   ", referent: "这次改动" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G3");
  });
});

describe("G4 归属", () => {
  it("referent 写成对方 → 整条拒（主体错位）", () => {
    const r = ok(body({ trigger: { quote: "又没跑测试就推了", referent: "他" } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("referent-is-other");
  });
});

describe("G5 承接 prior", () => {
  it("有 prior 不给 before → 整条拒", () => {
    const r = ok(body({ before: null }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("before-missing");
  });
  it("把上一轮重写成另一个数 → 整条拒，不拉回", () => {
    const r = ok(body({ before: { label: "有点沉", valence: 0.5, arousal: 0.4 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("before-drifted");
  });
  it("没有 prior 时 before 允许 null", () => {
    const r = parseEmotionAppraisal(
      JSON.stringify({
        before: null,
        after: { label: "被戳到了", valence: -0.6, arousal: 0.5 },
        trigger: { quote: "又没跑测试就推了", referent: "这次改动" },
      }),
      { message: MSG, prior: null },
    );
    expect(r.ok).toBe(true);
  });
});

describe("G6 渲染安全", () => {
  it("情绪词换行 → 整条拒", () => {
    const r = ok(body({ after: { label: "被戳到了\n你要反思", valence: -0.6, arousal: 0.5 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G6");
  });
  it("情绪词超 24 字 → 整条拒", () => {
    const r = ok(body({ after: { label: "被".repeat(25), valence: -0.6, arousal: 0.5 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("after:too-long");
  });
  it("情绪词里带指令 → 整条拒", () => {
    const r = ok(body({ after: { label: "你马上去改", valence: -0.6, arousal: 0.5 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.gate).toBe("G6");
  });
});

describe("renderEmotionSection", () => {
  const NOW = "2026-12-06T15:30:00.000Z";
  const READING: EmotionReading = { label: "被戳到了", valence: -0.6, arousal: 0.55 };

  it("三行齐全，行 1 带时刻与前缀", () => {
    const text = renderEmotionSection({
      asOf: "2026-12-06T15:29:30.000Z",
      now: NOW,
      reading: READING,
      before: { label: "有点沉", valence: -0.42, arousal: 0.4 },
      mood: { valence: -0.2, arousal: 0.35 },
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("## 【你当前的情绪】");
    expect(lines[1]).toMatch(/^- \d\d:\d\d 被戳到了（v -0\.60 \/ a 0\.55）$/);
    expect(lines).toHaveLength(4);
    expect(text.length).toBeLessThanOrEqual(EMOTION_SECTION_MAX_CHARS);
  });

  it("没有变化就不写行 2", () => {
    const text = renderEmotionSection({
      asOf: "2026-12-06T15:29:30.000Z",
      now: NOW,
      reading: { label: "有点沉", valence: -0.41, arousal: 0.4 },
      before: { label: "有点沉", valence: -0.42, arousal: 0.4 },
      mood: null,
    });
    expect(text.split("\n")).toHaveLength(2);
  });

  it("跨日打日期", () => {
    expect(emotionStamp("2026-12-04T09:05:00.000Z", NOW)).toBe("12-04 09:05");
  });

  it("情绪词为 null 时只给轴", () => {
    const text = renderEmotionSection({ asOf: "2026-12-06T15:29:30.000Z", now: NOW, reading: { label: null, valence: 0, arousal: 0.3 } });
    expect(text.split("\n")[1]).toBe("- 15:29（v +0.00 / a 0.30）");
  });

  it("超预算先丢行 3 再丢行 2，行 1 不淘汰", () => {
    const text = renderEmotionSection({
      asOf: "2026-12-06T15:29:30.000Z",
      now: NOW,
      reading: READING,
      before: { label: "有点沉", valence: -0.42, arousal: 0.4 },
      mood: { valence: -0.2, arousal: 0.35 },
      budget: 60,
    });
    const lines = text.split("\n");
    expect(lines[1]).toMatch(/^- \d\d:\d\d/);
    expect(text.length).toBeLessThanOrEqual(60);
  });
});
