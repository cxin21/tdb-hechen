/**
 * 规则链退场钉子（ADR-0032 §退场清单，2026-12-07）。
 *
 * 判据只有一条：**生产入口能不能走到它**。测试不是消费者——只被测试引用的符号
 * 是死代码或未完成的半成品，不是「会被走到的分支」。这批符号已被 LLM 自评取代，
 * 一旦被重新加回，同一件事就会有两个权威源（ADR-0032 A2），生产上表现为
 * 「卡印一个词、尾巴印另一个词」那类矛盾。
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SOUL_DIR = resolve(HERE, "..");
const SRC_DIR = resolve(HERE, "../..");

/** 已退场的符号：任何一个再出现，说明有人把旧引擎接回去了。 */
const RETIRED = [
  "appraiseEmotion",
  "applyAppraisalConsistency",
  "appraisalFromEpisode",
  "episodeAppraisal",
  "episodeAppraisalRaw",
  "emotionEventFromEpisode",
  "emotionReappraisalFromEpisode",
  "reappraisalDiffers",
  "emotionFromSignal",
  "pickTemplate",
  "pickTemplateRaw",
  "EMOTION_TEMPLATES",
  "TEMPLATE_BY_LABEL",
  "EMOTION_LABELS",
  "templateHalfLifeHours",
  "EMOTION_HALF_LIFE_SCALE",
  "APPRAISAL_RULE_REV",
  "rankLabelsByPad",
  "padTriple",
  "EMOTION_PAD_NEAR_MAX",
  "decayedStoredIntensity",
  "isStoredEmotionExpired",
  "moodWordFor",
  "behaviorFromMood",
  "reconcileMoodLabel",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("规则链退场：删掉的符号不许回来", () => {
  it("生产代码（不含测试）里不再出现任何已退场符号", () => {
    const hits: string[] = [];
    for (const file of walk(SRC_DIR)) {
      const text = readFileSync(file, "utf8");
      for (const name of RETIRED) {
        if (new RegExp("\\b" + name + "\\b", "u").test(text)) hits.push(relative(file) + ":" + name);
      }
      // EMOTION_TEMPLATE_VERSION 只从 emotion.ts 退场：新链的版本常量在 emotion-turn.ts，
      // 名字相同但含义不同（llm-self-appraisal-v1）。
      if (file.endsWith(join("soul", "emotion.ts")) && text.includes("EMOTION_TEMPLATE_VERSION")) {
        hits.push(relative(file) + ":EMOTION_TEMPLATE_VERSION");
      }
    }
    expect(hits).toEqual([]);
  });

  it("emotion-behavior.ts 已删除：七档词与 tone/initiative/shape 不再有实现", () => {
    expect(existsSync(join(SOUL_DIR, "emotion-behavior.ts"))).toBe(false);
  });

  it("turn-state 不再组装 flags：算完即弃的量不配占注入面", () => {
    const text = readFileSync(join(SOUL_DIR, "turn-state-assembler.ts"), "utf8");
    // 只查代码形态（字段声明/解构），注释里的「离散 flags 已退场」是这条判据本身的说明。
    expect(/^\s*flags\s*[?:,]/mu.test(text)).toBe(false);
    expect(/\bflags\b\s*:/u.test(text)).toBe(false);
    expect(text.includes("flagTrace")).toBe(false);
  });
});

function relative(file: string): string {
  return file.slice(SRC_DIR.length + 1).split("\\").join("/");
}