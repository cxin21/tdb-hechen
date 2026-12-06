/**
 * P5（2026-11-24）：情绪 → 状态。
 *
 * 旧版锁的是「每种心情该说哪一句」（LINE_BY_STANCE 四句模板），那版把情绪变成了四种角色扮演：
 * 109 条真实回复里每轮都是「接住 + 陪着」，带问句只有 3 条（ADR-0030 背景）。
 *
 * 这一版锁三件事：
 *  ① kind / initiative / tone 三个离散值（给编排层判「这一轮该不该我先开口」，不进正文）；
 *  ② mood 是**词**不是指令，且必须与数值同源（标签说「平静」而偏离 -0.4 时不能写「心里挺暖」）；
 *  ③ shape 由 valence / arousal 直接调制（唤醒高压句数、回暖给三句），不查「姿态 → 句子」表。
 */
import { describe, expect, it } from "vitest";
import {
  behaviorFromMood,
  isWithdrawLabel,
  shouldReconnect,
  WITHDRAW_ENTER_DEVIATION,
  WITHDRAW_EXIT_DEVIATION,
} from "../emotion-behavior.js";

describe("behaviorFromMood：25 个标签各自落一个姿态", () => {
  it("害羞落否认，主动性仍是 act", () => {
    const b = behaviorFromMood({ label: "害羞", valence: -0.3, baselineValence: 0 });
    expect(b?.kind).toBe("deny");
    expect(b?.initiative).toBe("act");
    expect(b?.tone).toBe("warm");
  });

  it("失望/委屈/失落都落收回，且 tone 转 terse", () => {
    for (const label of ["失望", "委屈", "失落", "难过", "愧疚"]) {
      const b = behaviorFromMood({ label, valence: -0.5, baselineValence: 0 });
      expect(b?.kind, label).toBe("withdraw");
      expect(b?.initiative, label).toBe("withdraw");
      expect(b?.tone, label).toBe("terse");
    }
  });

  it("恼火/烦躁落拒绝（ask：先问再动）", () => {
    for (const label of ["恼火", "烦躁"]) {
      const b = behaviorFromMood({ label, valence: -0.6, baselineValence: 0 });
      expect(b?.kind, label).toBe("refuse");
      expect(b?.initiative, label).toBe("ask");
    }
  });

  it("开心的正向标签落分享", () => {
    for (const label of ["开心", "振奋", "欣慰", "自豪", "感激", "安心", "释然"]) {
      const b = behaviorFromMood({ label, valence: 0.6, baselineValence: 0 });
      expect(b?.kind, label).toBe("share");
    }
  });

  it("平静/意外/无奈不产生心情词（没有偏离就没有味道）", () => {
    for (const label of ["平静", "意外", "无奈", "同情", "着急"]) {
      const b = behaviorFromMood({ label, valence: 0.05, baselineValence: 0 });
      expect(b?.kind, label).toBe("neutral");
      expect(b?.mood, label).toBe("");
    }
  });
});

describe("mood 是词，与数值同源", () => {
  it("同一个标签在不同偏离上给不同的词：不是查表，是读数", () => {
    const warm = behaviorFromMood({ label: "开心", valence: 0.6, baselineValence: 0 });
    const mild = behaviorFromMood({ label: "开心", valence: 0.15, baselineValence: 0 });
    expect(warm?.mood).not.toBe(mild?.mood);
    expect(warm?.mood.length).toBeGreaterThan(0);
  });

  it("偏离越深，词越沉", () => {
    const shallow = behaviorFromMood({ label: "失落", valence: -0.12, baselineValence: 0 });
    const deep = behaviorFromMood({ label: "失落", valence: -0.6, baselineValence: 0 });
    expect(shallow?.mood).toBe("有点没劲");
    expect(deep?.mood).toBe("心里很沉");
  });

  it("唤醒度高时同一个偏离换更急的词", () => {
    const calm = behaviorFromMood({ label: "难过", valence: -0.3, baselineValence: 0, arousal: 0.2 });
    const hot = behaviorFromMood({ label: "难过", valence: -0.3, baselineValence: 0, arousal: 0.8 });
    expect(calm?.mood).toBe("有点沉");
    expect(hot?.mood).toBe("心里发紧");
  });

  it("心情词不带指令口气：不含「应当/别/可以」这类祈使", () => {
    for (const label of ["害羞", "失望", "开心", "恼火"]) {
      const mood = behaviorFromMood({ label, valence: -0.3, baselineValence: 0 })?.mood ?? "";
      expect(mood).not.toMatch(/应当|应该|别|可以|不要|记得/u);
    }
  });
});

describe("shape：句数由连续量调制，不查姿态表", () => {
  it("回暖时给到三句（愿意多说），且句尾是松的", () => {
    const b = behaviorFromMood({ label: "开心", valence: 0.6, baselineValence: 0 });
    expect(b?.shape.clauses).toBe(3);
    expect(b?.shape.loose).toBe(true);
  });

  it("沉下去压到一句，句尾收紧", () => {
    const b = behaviorFromMood({ label: "失落", valence: -0.5, baselineValence: 0 });
    expect(b?.shape.clauses).toBe(1);
    expect(b?.shape.loose).toBe(false);
  });

  it("唤醒度高时即使心情好也只说一句：急了话短", () => {
    const b = behaviorFromMood({ label: "振奋", valence: 0.6, baselineValence: 0, arousal: 0.9 });
    expect(b?.shape.clauses).toBe(1);
  });

  it("常态两句", () => {
    const b = behaviorFromMood({ label: "平静", valence: 0, baselineValence: 0 });
    expect(b?.shape.clauses).toBe(2);
  });
});

describe("标签与偏离打架时以偏离为准", () => {
  it("标签是平静但偏离低于 -0.25：不能当没事发生，改判收回", () => {
    const b = behaviorFromMood({ label: "平静", valence: -0.4, baselineValence: 0 });
    expect(b?.kind).toBe("withdraw");
  });

  it("标签是开心但偏离低于 -0.25：账本没重算，改判收回", () => {
    const b = behaviorFromMood({ label: "开心", valence: -0.35, baselineValence: 0 });
    expect(b?.kind).toBe("withdraw");
  });

  it("偏离在 -0.25 以上时保留标签自己的姿态", () => {
    const b = behaviorFromMood({ label: "平静", valence: -0.2, baselineValence: 0 });
    expect(b?.kind).toBe("neutral");
  });
});

describe("强度门", () => {
  it("强度低于 0.05 视为情绪已衰完，不写旧账", () => {
    const b = behaviorFromMood({ label: "失落", valence: -0.5, intensity: 0.04 });
    expect(b).toBeNull();
  });

  it("强度缺失时按 valance 判，不因为没传强度就整条丢", () => {
    const b = behaviorFromMood({ label: "失落", valence: -0.5 });
    expect(b?.kind).toBe("withdraw");
  });

  it("标签为空返回 null：没有心境就不写任何字", () => {
    expect(behaviorFromMood({ label: "", valence: 0.5 })).toBeNull();
  });
});

describe("shouldReconnect：冷落过之后主动找话", () => {
  it("从收回区回到 -0.05 以上才算恢复", () => {
    expect(shouldReconnect(WITHDRAW_ENTER_DEVIATION, WITHDRAW_EXIT_DEVIATION)).toBe(true);
    expect(shouldReconnect(-0.4, 0)).toBe(true);
  });

  it("没进过收回区不算冷落：不需要补救动作", () => {
    expect(shouldReconnect(-0.1, 0)).toBe(false);
  });

  it("还没回到 -0.05 以上继续收着", () => {
    expect(shouldReconnect(-0.3, -0.2)).toBe(false);
  });

  it("非法数字一律 false，不靠 NaN 猜", () => {
    expect(shouldReconnect(Number.NaN, 0)).toBe(false);
    expect(shouldReconnect(-0.3, Number.NaN)).toBe(false);
  });
});

describe("isWithdrawLabel", () => {
  it("只认收回那一档，别的不算", () => {
    expect(isWithdrawLabel("失望")).toBe(true);
    expect(isWithdrawLabel("开心")).toBe(false);
    expect(isWithdrawLabel("恼火")).toBe(false);
    expect(isWithdrawLabel("")).toBe(false);
  });
});
